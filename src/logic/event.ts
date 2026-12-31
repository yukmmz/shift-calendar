import { addDays, diffDays, parts, weekday } from './date.ts'
import type { CalEvent, DateStr, Repeat } from './types.ts'

export const WEEK = '日月火水木金土'
export const NO_TITLE = '（タイトルなし）'

/** 新しい予定。予定は日付だけで持ち、時刻は無い */
export function newEvent(date: DateStr, color: Pick<CalEvent, 'color' | 'colorId'>): CalEvent {
  return {
    id: '',
    title: '',
    startDate: date,
    endDate: date,
    ...color,
    memo: '',
    repeat: null,
    exDates: [],
    updatedAt: 0,
    deletedAt: null,
  }
}

/** 開始日を動かす。日数は変えずに終了日も動かす */
export const moveStart = (e: CalEvent, date: DateStr): CalEvent => ({
  ...e,
  startDate: date,
  endDate: addDays(date, Math.max(0, diffDays(e.startDate, e.endDate))),
})

/** 保存できない理由。無ければ空文字 */
export function problem(e: CalEvent): string {
  if (!e.startDate || !e.endDate) return '開始日と終了日を入れてください'
  if (e.endDate < e.startDate) return '終了が開始より前になっています'
  if (e.repeat?.until && e.repeat.until < e.startDate) return '繰り返しの終わりが開始より前になっています'
  return ''
}

export const newRepeat = (freq: Repeat['freq']): Repeat => ({
  freq,
  interval: 1,
  weekdays: [],
  monthlyBy: 'date',
  until: null,
  count: null,
})

/** 毎週の曜日を付け外しする。開始日の曜日だけなら空で持つ（開始日を動かすと曜日もついてくる） */
export function toggleWeekday(r: Repeat, start: DateStr, wd: number): Repeat {
  const own = weekday(start)
  const cur = r.weekdays.length ? r.weekdays : [own]
  const next = (cur.includes(wd) ? cur.filter((x) => x !== wd) : [...cur, wd]).sort()
  return { ...r, weekdays: !next.length || (next.length === 1 && next[0] === own) ? [] : next }
}

const UNIT = { daily: '日', weekly: '週間', monthly: 'か月', yearly: '年' }
const EVERY = { daily: '毎日', weekly: '毎週', monthly: '毎月', yearly: '毎年' }
export const unitOf = (r: Repeat) => UNIT[r.freq]
export const nthText = (d: DateStr) => `第${Math.floor((parts(d).d - 1) / 7) + 1}${WEEK[weekday(d)]}曜日`

export function repeatText(r: Repeat, start: DateStr): string {
  let s = r.interval > 1 ? `${r.interval}${UNIT[r.freq]}ごと` : EVERY[r.freq]
  if (r.freq === 'weekly') s += ` ${(r.weekdays.length ? r.weekdays : [weekday(start)]).map((w) => WEEK[w]).join('・')}`
  if (r.freq === 'monthly') s += r.monthlyBy === 'date' ? ` ${parts(start).d}日` : ` ${nthText(start)}`
  if (r.until) s += `（${parts(r.until).y}/${parts(r.until).m}/${parts(r.until).d}まで）`
  if (r.count) s += `（${r.count}回）`
  return s
}

export const dateText = (d: DateStr) => `${parts(d).m}月${parts(d).d}日（${WEEK[weekday(d)]}）`

/** 詳細に出す期間。1日だけの予定なら空 */
export const spanText = (start: DateStr, end: DateStr) => (start === end ? '' : `${dateText(start)}〜${dateText(end)}`)
