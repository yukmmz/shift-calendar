import { addDays, diffDays, fromNum, parts, toNum, weekday } from './date.ts'
import type { CalEvent, DateStr, Repeat } from './types.ts'

/** 繰り返しの回の開始日（通し番号）を、begin 以降だけ古い順に出す。終わりの条件は見ない。開始日は必ず1回目に入る */
function* days(start: DateStr, r: Repeat, begin: number, end: number): Generator<number> {
  const s = toNum(start)
  const step = Math.max(1, r.interval)
  if (s >= begin && s <= end) yield s
  const ok = (n: number) => n > s && n >= begin
  if (r.freq === 'daily') {
    for (let n = s + Math.max(0, Math.ceil((begin - s) / step)) * step; n <= end; n += step) if (ok(n)) yield n
    return
  }
  const from = Math.max(s, begin)
  if (r.freq === 'weekly') {
    const wds = r.weekdays.length ? [...r.weekdays].sort((a, b) => a - b) : [weekday(start)]
    const sunday = s - weekday(start)
    for (let w = sunday + Math.floor((from - sunday) / 7 / step) * step * 7; w <= end; w += step * 7)
      for (const d of wds) if (ok(w + d) && w + d <= end) yield w + d
    return
  }
  const a = parts(start)
  const first = a.y * 12 + a.m - 1
  const months = r.freq === 'monthly' ? step : step * 12
  const b = parts(fromNum(from))
  const day = (y: number, m: number, d: number) => Date.UTC(y, m, d) / 86_400_000
  for (let k = first + Math.floor((b.y * 12 + b.m - 1 - first) / months) * months; ; k += months) {
    const y = Math.floor(k / 12)
    const m = k % 12
    const top = day(y, m, 1)
    if (top > end) return
    const byDate = r.freq === 'yearly' || r.monthlyBy === 'date'
    // 第n曜日は、その月で最初に来る同じ曜日から数える
    const n = top + (byDate ? a.d - 1 : ((((weekday(start) - top - 4) % 7) + 7) % 7) + Math.floor((a.d - 1) / 7) * 7)
    // 31日など、その日が無い月は飛ばす
    if (ok(n) && n <= end && n < day(y, m + 1, 1)) yield n
  }
}

/** from〜to に開始日が入る回の、開始日の一覧（除外した日も含む） */
function rawStarts(e: CalEvent, from: DateStr, to: DateStr): DateStr[] {
  const r = e.repeat
  if (!r) return e.startDate >= from && e.startDate <= to ? [e.startDate] : []
  const lo = toNum(from)
  const out: DateStr[] = []
  let c = 0
  // 回数の指定があるときだけ、最初から数える
  for (const n of days(e.startDate, r, r.count ? toNum(e.startDate) : lo, toNum(r.until && r.until < to ? r.until : to))) {
    if (r.count && ++c > r.count) break
    if (n >= lo) out.push(fromNum(n))
  }
  return out
}

export interface Occurrence {
  event: CalEvent
  start: DateStr
  end: DateStr
}

/** from〜to に少しでもかかる回。並びは 複数日 → 1日だけ */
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
  return out.sort(
    (a, b) =>
      long(a) - long(b) ||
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
  // 繰り返しをやめたら除いた日も捨てる。残すと、最初の回を除いていた予定が丸ごと見えなくなる
  const exDates = repeat ? old.exDates.map((d) => addDays(d, shift)) : []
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
