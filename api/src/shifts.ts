import { addDays, diffDays, isDate } from '../../src/logic/date.ts'
import { emptyDay } from '../../src/logic/shift.ts'
import type { DateStr, ShiftPreset } from '../../src/logic/types.ts'
import { sha256 } from './bytes.ts'
import { Changed } from './firestore.ts'
import type { Db, Doc, Write } from './firestore.ts'
import { ApiError, invalid } from './http.ts'

const MAX_RANGE = 366
const MAX_ITEMS = 62
// TODO: [ASSUMPTION] メモの長さの上限（文字）。アプリの画面には上限が無い
const MAX_NOTE = 2000
const KEEP_MS = 24 * 3600_000
// TODO: [ASSUMPTION] 変更がぶつかったときにやり直す回数、再送防止の番号の長さ、1回の掃除で消す数
const TRIES = 4
const MAX_KEY = 200
const CLEAN = 400

type Types = Map<string, ShiftPreset>
const readTypes = async (db: Db, uid: string): Promise<Types> =>
  new Map((await db.query(`users/${uid}`, 'shiftPresets', [])).map((d) => [d.data.id as string, d.data as unknown as ShiftPreset]))
/** 画面のシフトのボタンに出ているもの */
const usable = (p: ShiftPreset | undefined) => !!p && p.deletedAt === null && !p.hidden && !!p.name

export async function shiftTypes(db: Db, uid: string) {
  const list = [...(await readTypes(db, uid)).values()].filter((p) => p.deletedAt === null).sort((a, b) => a.order - b.order)
  return list.map((p) => ({
    id: p.id,
    label: p.name,
    startTime: p.start || null,
    endTime: p.end || null,
    color: p.color,
    sortOrder: p.order + 1,
    active: usable(p),
  }))
}

/** 日本時間の RFC 3339（秒まで） */
const jst = (t: string) => `${new Date(Date.parse(t) + 9 * 3600_000).toISOString().slice(0, 19)}+09:00`
/** Firestore の更新時刻をマイクロ秒の整数にする。古い版のアプリや圏外からの書き込みでも必ず増える */
export const versionOf = (updateTime: string) => {
  const [, sec, frac = ''] = /^(.+?)(?:\.(\d+))?Z$/.exec(updateTime)!
  return Date.parse(`${sec}Z`) * 1000 + Number(frac.padEnd(6, '0').slice(0, 6))
}

/** シフトが無い日（メモや割り当てだけの日を含む）は null */
function shiftOf(d: Doc | undefined, types: Types) {
  const type = types.get((d?.data.shiftIds as string[] | undefined)?.[0] ?? '')
  if (!d || !type) return null
  const date = d.data.id as DateStr
  const at = (day: DateStr, time: string) => `${day}T${time}:00+09:00`
  const { start, end } = type
  return {
    id: date,
    date,
    shiftTypeId: type.id,
    label: type.name,
    startAt: start ? at(date, start) : null,
    endAt: end ? at(start && end <= start ? addDays(date, 1) : date, end) : null,
    timezone: 'Asia/Tokyo',
    note: d.data.memo as string,
    version: versionOf(d.updateTime),
    createdAt: jst(d.createTime),
    updatedAt: jst(d.updateTime),
  }
}

export async function shiftsIn(db: Db, uid: string, q: URLSearchParams) {
  const from = q.get('from')
  const to = q.get('to')
  for (const [k, v] of [['from', from], ['to', to]]) if (!isDate(v)) throw invalid(`${k} must be a valid YYYY-MM-DD date`, { field: k })
  const n = diffDays(from!, to!) + 1
  if (n < 1) throw invalid('from must not be after to')
  if (n > MAX_RANGE) throw invalid(`the range must be ${MAX_RANGE} days or less`)
  const [types, days] = await Promise.all([
    readTypes(db, uid),
    db.query(`users/${uid}`, 'days', [
      ['id', 'GREATER_THAN_OR_EQUAL', from],
      ['id', 'LESS_THAN_OR_EQUAL', to],
    ]),
  ])
  const shifts = days.flatMap((d) => shiftOf(d, types) ?? []).sort((a, b) => (a.date < b.date ? -1 : 1))
  return { from, to, shifts }
}

interface Item {
  date: DateStr
  shiftTypeId: string
  /** undefined は今のメモを残す */
  note?: string
  /** undefined は確かめない。0 は「シフトがまだ無い」 */
  expected?: number
}
type Problem = { index: number; date: unknown; code: string; message: string }

function parseItem(x: unknown, index: number, types: Types, problems: Problem[]): Item {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const bad = (message: string, code = 'validation_error') => void problems.push({ index, date: o.date ?? null, code, message })
  if (!isDate(o.date)) bad('date must be a valid YYYY-MM-DD date')
  if (typeof o.shiftTypeId !== 'string' || !o.shiftTypeId) bad('shiftTypeId is required')
  else if (!usable(types.get(o.shiftTypeId))) bad('shiftTypeId does not exist or is not active', 'shift_type_not_found')
  const note = o.note === null ? '' : o.note
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_NOTE)) bad(`note must be a string of ${MAX_NOTE} characters or less, or null`)
  const expected = o.expectedVersion === null ? 0 : o.expectedVersion
  if (expected !== undefined && !(Number.isSafeInteger(expected) && (expected as number) >= 0)) bad('expectedVersion must be an integer of 0 or more, or null')
  return { date: o.date as string, shiftTypeId: o.shiftTypeId as string, note: note as string | undefined, expected: expected as number | undefined }
}

/** 読んだ後に別の変更が入ったら、読み直してやり直す */
async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (!(e instanceof Changed)) throw e
      if (i === TRIES) throw new ApiError(409, 'conflict', 'the calendar is being changed, try again')
    }
  }
}

const dayPath = (uid: string, date: DateStr) => `users/${uid}/days/${date}`
/** 決めた欄だけを書き、割り当てなどは触らない。読んだ時から変わっていたら書かない */
const dayWrite = (path: string, old: Doc | undefined, date: DateStr, part: { shiftIds: string[]; memo?: string }): Write => {
  const change = { ...part, updatedAt: Date.now(), deletedAt: null }
  return old
    ? { path, data: change, only: Object.keys(change), when: { updateTime: old.updateTime } }
    : { path, data: { ...emptyDay(date), ...change }, when: { exists: false } }
}

/** 保存の結果。書き込みの時刻は保存するまで分からないので、時刻を受け取って作る */
type Result = (time: string) => NonNullable<ReturnType<typeof shiftOf>>[]

/** 確かめて、書く内容を作る。まだ保存はしない */
async function plan(db: Db, uid: string, items: Item[], types: Types, batch: boolean): Promise<{ writes: Write[]; result: Result }> {
  const docs = await db.get(items.map((i) => dayPath(uid, i.date)))
  const list = items.map((i) => {
    const path = dayPath(uid, i.date)
    const old = docs.get(path)
    const ids = (old?.data.shiftIds ?? []) as string[]
    const part = { shiftIds: [i.shiftTypeId], ...(i.note === undefined ? {} : { memo: i.note }) }
    // 同じ内容なら書かない。返事が届かず送り直しても、version が変わらず、競合にもならない
    const same = !!old && ids.length === 1 && ids[0] === i.shiftTypeId && (i.note === undefined || i.note === old.data.memo)
    return { path, old, part, same, date: i.date }
  })
  const conflicts = items.flatMap((i, index) => {
    if (list[index].same) return []
    const current = shiftOf(docs.get(dayPath(uid, i.date)), types)
    return i.expected !== undefined && i.expected !== (current?.version ?? 0) ? [{ index, date: i.date, current }] : []
  })
  if (conflicts.length) {
    throw new ApiError(409, 'conflict', 'the shift was changed by someone else', batch ? { items: conflicts } : { current: conflicts[0].current })
  }
  return {
    writes: list.filter((x) => !x.same).map((x) => dayWrite(x.path, x.old, x.date, x.part)),
    result: (time) =>
      list.map(({ path, old, part, same, date }) =>
        shiftOf(
          same ? old : { path, data: { ...(old?.data ?? emptyDay(date)), ...part }, createTime: old?.createTime ?? time, updateTime: time },
          types,
        )!,
      ),
  }
}

export async function putShift(db: Db, uid: string, date: string, body: Record<string, unknown>) {
  const types = await readTypes(db, uid)
  const problems: Problem[] = []
  const item = parseItem({ ...body, date }, 0, types, problems)
  if (problems.length) throw new ApiError(422, problems[0].code, problems[0].message, { date })
  return retry(async () => {
    const { writes, result } = await plan(db, uid, [item], types, false)
    const [time] = await db.commit(writes)
    return result(time)[0]
  })
}

export async function deleteShift(db: Db, uid: string, date: string) {
  if (!isDate(date)) throw invalid('date must be a valid YYYY-MM-DD date', { date })
  const types = await readTypes(db, uid)
  return retry(async () => {
    const path = dayPath(uid, date)
    const old = (await db.get([path])).get(path)
    if (!shiftOf(old, types)) return { date, deleted: false }
    await db.commit([dayWrite(path, old, date, { shiftIds: [] })])
    return { date, deleted: true }
  })
}

/** 控えに書く仮の時刻。シフトと控えは1回でまとめて書くので、本当の時刻は控え自身の更新時刻と同じ */
const LATER = '1970-01-01T00:00:00Z'

function replyOf(d: Doc) {
  const shifts = JSON.parse(d.data.reply as string) as ReturnType<Result>
  const fix = (t: string) => (t === jst(LATER) ? jst(d.updateTime) : t)
  return { shifts: shifts.map((s) => ({ ...s, version: s.version || versionOf(d.updateTime), createdAt: fix(s.createdAt), updatedAt: fix(s.updatedAt) })) }
}

export async function putBatch(db: Db, uid: string, tokenId: string, key: string | null, body: Record<string, unknown>) {
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > MAX_ITEMS) throw invalid(`items must be an array of 1 to ${MAX_ITEMS} shifts`)
  if (key !== null && !(key.length >= 1 && key.length <= MAX_KEY)) throw invalid(`Idempotency-Key must be 1 to ${MAX_KEY} characters`)
  const raw = body.items as unknown[]
  const bodyHash = await sha256(JSON.stringify(raw))
  const path = key === null ? '' : `apiReplies/${await sha256(`${tokenId}\n${key}`)}`

  return retry(async () => {
    const sent = path ? (await db.get([path])).get(path) : undefined
    if (sent && (sent.data.expiresAt as number) > Date.now()) {
      if (sent.data.bodyHash !== bodyHash) throw new ApiError(409, 'conflict', 'this Idempotency-Key was used with a different body')
      return replyOf(sent)
    }
    const types = await readTypes(db, uid)
    const { writes, result } = await plan(db, uid, parseItems(raw, types), types, true)
    if (path) {
      writes.push({
        path,
        data: { uid, bodyHash, reply: JSON.stringify(result(LATER)), expiresAt: Date.now() + KEEP_MS },
        when: sent ? { updateTime: sent.updateTime } : { exists: false },
      })
    }
    const [time] = await db.commit(writes)
    return { shifts: result(time) }
  })
}

function parseItems(raw: unknown[], types: Types): Item[] {
  const problems: Problem[] = []
  const items = raw.map((x, i) => parseItem(x, i, types, problems))
  const seen = new Set<string>()
  items.forEach((i, index) => {
    if (isDate(i.date) && seen.has(i.date)) problems.push({ index, date: i.date, code: 'validation_error', message: 'the same date appears twice' })
    seen.add(i.date)
  })
  if (problems.length) {
    const code = problems.every((p) => p.code === 'shift_type_not_found') ? 'shift_type_not_found' : 'validation_error'
    throw new ApiError(422, code, 'nothing was saved because some items are invalid', { items: problems })
  }
  return items
}

/** 期限の切れた再送防止の控えを消す */
export async function cleanUp(db: Db) {
  await drop(db, [['expiresAt', 'LESS_THAN', Date.now()]])
}
/** その人の控えを全部消す。控えにはメモの写しが入っている */
export const dropReplies = (db: Db, uid: string) => drop(db, [['uid', 'EQUAL', uid]])

async function drop(db: Db, where: Parameters<Db['query']>[2]) {
  for (;;) {
    const list = await db.query('', 'apiReplies', where, { limit: CLEAN, bare: true })
    await db.commit(list.map((d) => ({ path: d.path, drop: true })))
    if (list.length < CLEAN) return
  }
}
