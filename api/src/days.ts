import { isDate } from '../../src/logic/date.ts'
import type { Assign, AssignPreset, DateStr } from '../../src/logic/types.ts'
import { expectedOf, jst, noteOf, rangeOf, retry, versionOf } from './common.ts'
import type { Body } from './common.ts'
import type { Db, Doc } from './firestore.ts'
import { ApiError, invalid } from './http.ts'
import { dayPath, daysIn, dayWrite, readTypes, shiftOf, usable } from './shifts.ts'
import type { Types } from './shifts.ts'

// TODO: [ASSUMPTION] 1日の割り当ての数と、文字の長さの上限。アプリの画面には上限が無い
const MAX_ASSIGNS = 20
const MAX_LABEL = 50
/** 色を省いたとき。アプリで新しいボタンを作ったときの色と同じ */
const COLOR = '#5b7fa6'

const readAssignTypes = async (db: Db, uid: string) =>
  (await db.query(`users/${uid}`, 'assignPresets', [])).map((d) => d.data as unknown as AssignPreset)

export async function assignmentTypes(db: Db, uid: string) {
  const list = (await readAssignTypes(db, uid)).filter((p) => p.deletedAt === null).sort((a, b) => a.order - b.order)
  return list.map((p) => ({ id: p.id, label: p.name, color: p.color, sortOrder: p.order + 1, active: usable(p) }))
}

/** 1日の全部。何も入っていない日は version が 0 */
function dayOf(date: DateStr, d: Doc | undefined, types: Types) {
  const shift = shiftOf(d, types)
  const assigns = (d?.data.assigns ?? []) as Assign[]
  const note = (d?.data.memo ?? '') as string
  const filled = !!d && (!!shift || assigns.length > 0 || note !== '')
  return {
    date,
    shift,
    assignments: assigns.map((a) => ({ label: a.name, color: a.color })),
    note,
    version: filled ? versionOf(d.updateTime) : 0,
    updatedAt: filled ? jst(d.updateTime) : null,
  }
}

export async function listDays(db: Db, uid: string, q: URLSearchParams) {
  const { from, to } = rangeOf(q)
  const [types, docs] = await Promise.all([readTypes(db, uid), daysIn(db, uid, from, to)])
  const days = docs.map((d) => dayOf(d.data.id as DateStr, d, types)).filter((d) => d.version)
  return { from, to, days: days.sort((a, b) => (a.date < b.date ? -1 : 1)) }
}

async function parseAssigns(db: Db, uid: string, x: unknown): Promise<Assign[]> {
  if (!Array.isArray(x) || x.length > MAX_ASSIGNS) throw invalid(`assignments must be an array of ${MAX_ASSIGNS} or less`)
  const types = x.some((a) => a?.assignmentTypeId !== undefined) ? await readAssignTypes(db, uid) : []
  return x.map((a, index) => {
    if (a?.assignmentTypeId !== undefined) {
      const p = types.find((t) => t.id === a.assignmentTypeId)
      if (!p || !usable(p)) throw new ApiError(422, 'assignment_type_not_found', 'assignmentTypeId does not exist or is not active', { index })
      return { name: p.name, color: p.color }
    }
    if (typeof a?.label !== 'string' || !a.label.trim() || a.label.length > MAX_LABEL) throw invalid(`each assignment needs an assignmentTypeId, or a label of 1 to ${MAX_LABEL} characters`, { index })
    if (a.color !== undefined && !(typeof a.color === 'string' && /^#[0-9a-f]{6}$/i.test(a.color))) throw invalid('color must look like #5b7fa6', { index })
    return { name: a.label.trim(), color: a.color ?? COLOR }
  })
}

/** 割り当てとメモを変える。送られた欄だけを置き換え、シフトは触らない */
export async function putDay(db: Db, uid: string, date: string, body: Body) {
  if (!isDate(date)) throw invalid('date must be a valid YYYY-MM-DD date', { date })
  const memo = noteOf(body.note)
  const expected = expectedOf(body.expectedVersion)
  if (body.assignments === undefined && memo === undefined) throw invalid('send assignments, note or both')
  const assigns = body.assignments === undefined ? undefined : await parseAssigns(db, uid, body.assignments)
  const types = await readTypes(db, uid)
  return retry(async () => {
    const path = dayPath(uid, date)
    const old = (await db.get([path])).get(path)
    const now = dayOf(date, old, types)
    const same =
      (memo === undefined || memo === now.note) &&
      (assigns === undefined || JSON.stringify(assigns.map((a) => [a.name, a.color])) === JSON.stringify(now.assignments.map((a) => [a.label, a.color])))
    if (same) return now
    if (expected !== undefined && expected !== now.version) throw new ApiError(409, 'conflict', 'the day was changed by someone else', { current: now })
    const part = { ...(assigns ? { assigns } : {}), ...(memo === undefined ? {} : { memo }) }
    const [time] = await db.commit([dayWrite(path, old, date, part)])
    return dayOf(date, { path, data: { ...old?.data, id: date, ...part }, createTime: old?.createTime ?? time, updateTime: time }, types)
  })
}
