import { addDays, diffDays, fromNum, parts, toNum, weekday } from './date.ts'
import type { CalEvent, DateStr, Repeat } from './types.ts'

const nth = (d: number) => Math.floor((d - 1) / 7)

/** 開始日の繰り返しとして、その日が回に当たるか（終わりの条件は見ない） */
export function matches(start: DateStr, r: Repeat, day: DateStr): boolean {
  const diff = diffDays(start, day)
  if (diff < 0) return false
  if (diff === 0) return true
  const n = Math.max(1, r.interval)
  const a = parts(start)
  const b = parts(day)
  if (r.freq === 'daily') return diff % n === 0
  if (r.freq === 'weekly') {
    const weeks = Math.floor((diff + weekday(start)) / 7)
    const wds = r.weekdays.length ? r.weekdays : [weekday(start)]
    return weeks % n === 0 && wds.includes(weekday(day))
  }
  if (r.freq === 'monthly') {
    if (((b.y - a.y) * 12 + b.m - a.m) % n !== 0) return false
    // 31日など、その日が無い月は飛ばす
    return r.monthlyBy === 'date' ? a.d === b.d : weekday(start) === weekday(day) && nth(a.d) === nth(b.d)
  }
  return (b.y - a.y) % n === 0 && a.m === b.m && a.d === b.d
}

/** from〜to に開始日が入る回の、開始日の一覧（除外した日も含む） */
function rawStarts(e: CalEvent, from: DateStr, to: DateStr): DateStr[] {
  const r = e.repeat
  if (!r) return e.startDate >= from && e.startDate <= to ? [e.startDate] : []
  const end = r.until && r.until < to ? r.until : to
  const s = toNum(e.startDate)
  // 回数の指定があるときだけ、最初から数える
  const begin = r.count ? s : Math.max(s, toNum(from))
  const out: DateStr[] = []
  let c = 0
  for (let n = begin; n <= toNum(end); n++) {
    const d = fromNum(n)
    if (!matches(e.startDate, r, d)) continue
    if (r.count && ++c > r.count) break
    if (d >= from) out.push(d)
  }
  return out
}

export interface Occurrence {
  event: CalEvent
  start: DateStr
  end: DateStr
}

/** from〜to に少しでもかかる回。並びは 複数日 → 終日 → 開始時刻 */
export function occurrences(events: CalEvent[], from: DateStr, to: DateStr): Occurrence[] {
  const out: Occurrence[] = []
  for (const event of events) {
    if (event.deletedAt !== null) continue
    const len = diffDays(event.startDate, event.endDate)
    for (const start of rawStarts(event, addDays(from, -len), to)) {
      if (!event.exDates.includes(start)) out.push({ event, start, end: addDays(start, len) })
    }
  }
  const long = (o: Occurrence) => (o.start < o.end ? 0 : 1)
  const time = (o: Occurrence) => (o.event.allDay ? '' : o.event.startTime)
  return out.sort(
    (a, b) =>
      long(a) - long(b) ||
      time(a).localeCompare(time(b)) ||
      a.start.localeCompare(b.start) ||
      a.event.title.localeCompare(b.event.title),
  )
}

export type Scope = 'one' | 'following' | 'all'
/** 変更の結果。save を保存し、trash をゴミ箱へ移す */
export interface Change {
  save: CalEvent[]
  trash: CalEvent[]
}

/** occ の回より前で打ち切る。回が残らなければ null */
function cutBefore(e: CalEvent, occ: DateStr): CalEvent | null {
  if (occ <= e.startDate) return null
  return { ...e, repeat: { ...e.repeat!, until: addDays(occ, -1), count: null } }
}

export function removeEvent(e: CalEvent, occ: DateStr, scope: Scope): Change {
  if (!e.repeat || scope === 'all') return { save: [], trash: [e] }
  if (scope === 'one') return { save: [{ ...e, exDates: [...e.exDates, occ] }], trash: [] }
  const head = cutBefore(e, occ)
  return head ? { save: [head], trash: [] } : { save: [], trash: [e] }
}

/** 開始日を動かしたとき、開始日の曜日だけの毎週の繰り返しは曜日も一緒に動かす */
function moveWeekday(r: Repeat | null, from: DateStr, to: DateStr): Repeat | null {
  if (!r || r.freq !== 'weekly' || r.weekdays.length !== 1 || r.weekdays[0] !== weekday(from)) return r
  return { ...r, weekdays: [weekday(to)] }
}

/**
 * 予定の変更。edited は occ の回を編集した結果（startDate・endDate はその回の日付）。
 * newId は「この日だけ」「これ以降」で新しくできる予定の id。
 */
export function editEvent(old: CalEvent, edited: CalEvent, occ: DateStr, scope: Scope, newId: string): Change {
  if (!old.repeat) return { save: [{ ...edited, id: old.id }], trash: [] }
  const shift = diffDays(occ, edited.startDate)
  const repeat = moveWeekday(edited.repeat, occ, edited.startDate)
  if (scope === 'one') {
    return {
      save: [
        { ...old, exDates: [...old.exDates, occ] },
        { ...edited, id: newId, repeat: null, exDates: [] },
      ],
      trash: [],
    }
  }
  const exDates = old.exDates.map((d) => addDays(d, shift))
  const head = scope === 'following' ? cutBefore(old, occ) : null
  if (head) {
    // 回数の指定が変わっていなければ、残りの回数に直す
    const same = repeat?.count && repeat.count === old.repeat.count
    const done = same ? rawStarts(old, old.startDate, addDays(occ, -1)).length : 0
    const rest = repeat && { ...repeat, count: same ? repeat.count! - done : repeat.count }
    return {
      save: [head, { ...edited, id: newId, repeat: rest, exDates: exDates.filter((d) => d > edited.startDate) }],
      trash: [],
    }
  }
  const startDate = addDays(old.startDate, shift)
  const endDate = addDays(startDate, diffDays(edited.startDate, edited.endDate))
  return { save: [{ ...edited, id: old.id, startDate, endDate, repeat, exDates }], trash: [] }
}
