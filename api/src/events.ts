import { colorList, eventColor, firstColor } from '../../src/logic/color.ts'
import { addDays, diffDays, isDate, weekday } from '../../src/logic/date.ts'
import { moveStart, newEvent, newRepeat } from '../../src/logic/event.ts'
import { editEvent, occurrences, removeEvent } from '../../src/logic/repeat.ts'
import type { Change, Scope } from '../../src/logic/repeat.ts'
import type { CalEvent, ColorPreset, DateStr, Repeat } from '../../src/logic/types.ts'
import { sha256 } from './bytes.ts'
import { expectedOf, jst, noteOf, rangeOf, retry, versionOf } from './common.ts'
import type { Body } from './common.ts'
import type { Db, Doc, Write } from './firestore.ts'
import { ApiError, invalid } from './http.ts'

// TODO: [ASSUMPTION] タイトルの長さ・1件の日数・繰り返しの数・受け付ける年の範囲。回を数える計算が長引かないようにする
const MAX_TITLE = 200
const MAX_DAYS = 366
const MAX_TIMES = 999
const YEARS = ['2000-01-01', '2100-12-31']
const MAX_KEY = 200

const readColors = async (db: Db, uid: string) => (await db.query(`users/${uid}`, 'colorPresets', [])).map((d) => d.data as unknown as ColorPreset)
export const eventColors = async (db: Db, uid: string) =>
  colorList(await readColors(db, uid)).map((p, i) => ({ id: p.id, label: p.name, color: p.color, sortOrder: i + 1 }))

const eventPath = (uid: string, id: string) => `users/${uid}/events/${id}`
const asEvent = (d: Doc) => d.data as unknown as CalEvent

function view(e: CalEvent, createTime: string, updateTime: string, colors: ColorPreset[]) {
  const { color, name } = eventColor(e, colors)
  return {
    id: e.id,
    title: e.title,
    startDate: e.startDate,
    endDate: e.endDate,
    colorId: e.colorId ?? null,
    color,
    colorLabel: name,
    note: e.memo,
    repeat: e.repeat,
    excludedDates: e.exDates,
    version: versionOf(updateTime),
    createdAt: jst(createTime),
    updatedAt: jst(updateTime),
  }
}
const viewDoc = (d: Doc, colors: ColorPreset[]) => view(asEvent(d), d.createTime, d.updateTime, colors)

export async function listEvents(db: Db, uid: string, q: URLSearchParams) {
  const { from, to } = rangeOf(q)
  dateIn(from, 'from')
  dateIn(to, 'to')
  const find = (...where: Parameters<Db['query']>[2]) => db.query(`users/${uid}`, 'events', where)
  // 終わりが from 以降のものと、最初の回は過ぎたが続いているかもしれない繰り返し
  const [colors, later, repeating] = await Promise.all([
    readColors(db, uid),
    find(['endDate', 'GREATER_THAN_OR_EQUAL', from]),
    find(['repeat.freq', 'IN', ['daily', 'weekly', 'monthly', 'yearly']]),
  ])
  const docs = new Map([...later, ...repeating].map((d) => [d.data.id as string, d]))
  const list = occurrences([...docs.values()].map(asEvent), from, to)
    .map((o) => ({ eventId: o.event.id, title: o.event.title, startDate: o.start, endDate: o.end }))
    .sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0))
  const ids = [...new Set(list.map((o) => o.eventId))]
  return { from, to, events: ids.map((id) => viewDoc(docs.get(id)!, colors)), occurrences: list }
}

/** ゴミ箱の中のものは、無いものとして扱う */
async function read(db: Db, uid: string, id: string): Promise<Doc | undefined> {
  const path = eventPath(uid, id)
  const d = (await db.get([path])).get(path)
  return d?.data.deletedAt === null ? d : undefined
}
const notFound = () => new ApiError(404, 'not_found', 'no such event')

export async function getEvent(db: Db, uid: string, id: string) {
  const d = await read(db, uid, id)
  if (!d) throw notFound()
  return viewDoc(d, await readColors(db, uid))
}

const dateIn = (x: unknown, name: string): DateStr => {
  if (!isDate(x) || x < YEARS[0] || x > YEARS[1]) throw invalid(`${name} must be a valid YYYY-MM-DD date from 2000 to 2100`, { field: name })
  return x
}
const times = (x: unknown, name: string): number => {
  if (!Number.isInteger(x) || (x as number) < 1 || (x as number) > MAX_TIMES) throw invalid(`${name} must be an integer from 1 to ${MAX_TIMES}`, { field: name })
  return x as number
}

function parseRepeat(x: unknown, start: DateStr): Repeat | null {
  if (x === null) return null
  const o = (typeof x === 'object' && !Array.isArray(x) ? x : {}) as Body
  const freq = o.freq as Repeat['freq']
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(freq)) throw invalid('repeat.freq must be daily, weekly, monthly or yearly')
  const r = newRepeat(freq)
  if (o.interval !== undefined) r.interval = times(o.interval, 'repeat.interval')
  if (o.monthlyBy !== undefined) {
    if (o.monthlyBy !== 'date' && o.monthlyBy !== 'weekday') throw invalid('repeat.monthlyBy must be date or weekday')
    r.monthlyBy = o.monthlyBy
  }
  if (o.weekdays !== undefined) {
    const w = o.weekdays
    if (!Array.isArray(w) || !w.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)) throw invalid('repeat.weekdays must be numbers from 0 (Sunday) to 6')
    const list = freq === 'weekly' ? [...new Set(w as number[])].sort() : []
    // アプリと同じく、開始日の曜日だけなら空で持つ
    r.weekdays = list.length === 1 && list[0] === weekday(start) ? [] : list
  }
  if (o.until !== undefined && o.until !== null) r.until = dateIn(o.until, 'repeat.until')
  if (o.count !== undefined && o.count !== null) r.count = times(o.count, 'repeat.count')
  if (r.until && r.count) throw invalid('use repeat.until or repeat.count, not both')
  return r
}

/** 送られた欄だけを変える */
function applyBody(e: CalEvent, body: Body, colors: ColorPreset[]): CalEvent {
  let n = { ...e }
  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.length > MAX_TITLE) throw invalid(`title must be a string of ${MAX_TITLE} characters or less`)
    n.title = body.title.trim()
    if (!n.title) throw invalid('title must not be empty')
  }
  // 終わりを省いたら、日数は変えずに動かす
  if (body.startDate !== undefined) n = moveStart(n, dateIn(body.startDate, 'startDate'))
  if (body.endDate !== undefined) n.endDate = dateIn(body.endDate, 'endDate')
  if (n.endDate < n.startDate) throw invalid('endDate must not be before startDate')
  if (body.endDate !== undefined && diffDays(n.startDate, n.endDate) >= MAX_DAYS) throw invalid(`an event can be up to ${MAX_DAYS} days long`)
  if (body.colorId !== undefined) {
    const p = colorList(colors).find((c) => c.id === body.colorId)
    if (!p) throw new ApiError(422, 'event_color_not_found', 'colorId does not exist')
    n.colorId = p.id
    n.color = p.color
  }
  n.memo = noteOf(body.note) ?? n.memo
  if (body.repeat !== undefined) n.repeat = parseRepeat(body.repeat, n.startDate)
  if (n.repeat?.until && n.repeat.until < n.startDate) throw invalid('repeat.until must not be before startDate')
  return n
}

export async function createEvent(db: Db, uid: string, tokenId: string, key: string | null, body: Body) {
  if (key !== null && !(key.length >= 1 && key.length <= MAX_KEY)) throw invalid(`Idempotency-Key must be 1 to ${MAX_KEY} characters`)
  const colors = await readColors(db, uid)
  const event = applyBody(newEvent(dateIn(body.startDate, 'startDate'), firstColor(colors)), body, colors)
  if (!event.title) throw invalid('title is required')
  // 同じ番号・同じ内容の再送は同じ id になり、2件にならない
  const hash = key === null ? '' : await sha256(`${tokenId}\n${key}\n${JSON.stringify(body)}`)
  event.id = hash ? hash.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5') : crypto.randomUUID()
  event.updatedAt = Date.now()
  const path = eventPath(uid, event.id)
  return retry(async () => {
    const old = key === null ? undefined : (await db.get([path])).get(path)
    if (old?.data.deletedAt === null) return viewDoc(old, colors)
    if (old) throw new ApiError(409, 'conflict', 'the event made with this Idempotency-Key was deleted')
    const [time] = await db.commit([{ path, data: { ...event }, when: { exists: false } }])
    return view(event, time, time, colors)
  })
}

const SCOPES: Record<string, Scope> = { this: 'one', following: 'following', all: 'all' }
/** 繰り返しの予定で、どの回をどこまで変えるか。決めずに送られたら、全部を変えてしまわないよう断る */
function target(e: CalEvent, scope: unknown, date: unknown): { occ: DateStr; scope: Scope } {
  if (scope !== undefined && !(typeof scope === 'string' && Object.hasOwn(SCOPES, scope))) throw invalid('scope must be this, following or all')
  if (!e.repeat) return { occ: e.startDate, scope: 'all' }
  if (scope === undefined) throw invalid('this event repeats: send scope (this, following or all), and occurrenceDate for this or following')
  if (scope === 'all' && date === undefined) return { occ: e.startDate, scope: 'all' }
  const day = dateIn(date, 'occurrenceDate')
  if (!occurrences([e], day, day).some((o) => o.start === day)) throw invalid('occurrenceDate must be the start date of one of the occurrences')
  return { occ: day, scope: SCOPES[scope as string] }
}

/** 変更の結果を1回でまとめて書く。old は読んだ時から変わっていたら書かない */
async function write(db: Db, uid: string, old: Doc, c: Change, colors: ColorPreset[]) {
  const now = Date.now()
  const list = [...c.save, ...c.trash.map((e) => ({ ...e, deletedAt: now }))].map((e) => ({ ...e, updatedAt: now }))
  const times = await db.commit(
    list.map((e): Write => ({ path: eventPath(uid, e.id), data: { ...e }, when: e.id === old.data.id ? { updateTime: old.updateTime } : { exists: false } })),
  )
  return list.flatMap((e, i) => (e.deletedAt === null ? [view(e, e.id === old.data.id ? old.createTime : times[i], times[i], colors)] : []))
}
function check(d: Doc, expected: number | undefined, colors: ColorPreset[]) {
  if (expected !== undefined && expected !== versionOf(d.updateTime)) throw new ApiError(409, 'conflict', 'the event was changed by someone else', { current: viewDoc(d, colors) })
}

export async function patchEvent(db: Db, uid: string, id: string, body: Body) {
  const expected = expectedOf(body.expectedVersion)
  const colors = await readColors(db, uid)
  return retry(async () => {
    const d = await read(db, uid, id)
    if (!d) throw notFound()
    check(d, expected, colors)
    const old = asEvent(d)
    const { occ, scope } = target(old, body.scope, body.occurrenceDate)
    if (scope === 'one' && old.repeat && body.repeat !== undefined) throw invalid('repeat cannot be changed with scope this')
    // この日だけなら繰り返しは外れるので、元の繰り返しの終わりとは比べない
    const shown = { ...old, repeat: scope === 'one' ? null : old.repeat, startDate: occ, endDate: addDays(occ, diffDays(old.startDate, old.endDate)) }
    const edited = applyBody(shown, body, colors)
    return { events: await write(db, uid, d, editEvent(old, edited, occ, scope, crypto.randomUUID()), colors) }
  })
}

export async function deleteEvent(db: Db, uid: string, id: string, q: URLSearchParams) {
  const v = q.get('expectedVersion')
  const expected = expectedOf(v === null ? undefined : Number(v || NaN))
  const colors = await readColors(db, uid)
  return retry(async () => {
    const d = await read(db, uid, id)
    if (!d) return { id, deleted: false, events: [] }
    check(d, expected, colors)
    const old = asEvent(d)
    const date = q.get('occurrenceDate') ?? undefined
    // もう消した回をもう一度消しても、エラーにしない
    if (old.repeat && q.get('scope') === 'this' && isDate(date) && old.exDates.includes(date)) return { id, deleted: false, events: [] }
    const { occ, scope } = target(old, q.get('scope') ?? undefined, date)
    return { id, deleted: true, events: await write(db, uid, d, removeEvent(old, occ, scope), colors) }
  })
}
