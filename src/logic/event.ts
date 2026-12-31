import { addDays, diffDays, fromNum, parts, toNum, weekday } from './date.ts'
import type { CalEvent, DateStr, Repeat } from './types.ts'

export const COLORS = ['#039be5', '#d50000', '#0b8043', '#f6bf26', '#8e24aa', '#e67c73', '#616161', '#f4511e', '#33b679', '#3f51b5', '#7986cb']
export const WEEK = '日月火水木金土'
export const NO_TITLE = '（タイトルなし）'

const pad = (n: number) => String(n).padStart(2, '0')
const DAY = 1440
const mins = (d: DateStr, t: string) => toNum(d) * DAY + Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const split = (n: number) => {
  const m = n % DAY
  return { date: fromNum(Math.floor(n / DAY)), time: `${pad(Math.floor(m / 60))}:${pad(m % 60)}` }
}

// TODO: [ASSUMPTION] 初期値は Google カレンダーにならい、次のちょうどの時刻から1時間（日をまたがないよう22時まで）
/** 新しい予定 */
export function newEvent(date: DateStr, now = new Date()): CalEvent {
  const h = Math.min(now.getHours() + 1, 22)
  return {
    id: '',
    title: '',
    startDate: date,
    endDate: date,
    allDay: false,
    startTime: `${pad(h)}:00`,
    endTime: `${pad(h + 1)}:00`,
    color: COLORS[0],
    location: '',
    memo: '',
    repeat: null,
    exDates: [],
    updatedAt: 0,
    deletedAt: null,
  }
}

/** 開始を動かす。長さは変えずに終了も動かす */
export function moveStart(e: CalEvent, date: DateStr, time: string): CalEvent {
  const moved = { ...e, startDate: date, startTime: time }
  if (e.allDay || !time || !e.startTime || !e.endTime) {
    return { ...moved, endDate: addDays(date, Math.max(0, diffDays(e.startDate, e.endDate))) }
  }
  const len = Math.max(0, mins(e.endDate, e.endTime) - mins(e.startDate, e.startTime))
  const end = split(mins(date, time) + len)
  return { ...moved, endDate: end.date, endTime: end.time }
}

/** 保存できない理由。無ければ空文字 */
export function problem(e: CalEvent): string {
  if (!e.startDate || !e.endDate) return '開始日と終了日を入れてください'
  if (!e.allDay && (!e.startTime || !e.endTime)) return '開始と終了の時刻を入れてください'
  if (e.endDate < e.startDate) return '終了が開始より前になっています'
  if (!e.allDay && mins(e.endDate, e.endTime) < mins(e.startDate, e.startTime)) return '終了が開始より前になっています'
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

/** 詳細に出す時刻。日をまたぐときは日付も付ける */
export function timeText(e: CalEvent, start: DateStr, end: DateStr): string {
  if (e.allDay) return start === end ? '終日' : `${dateText(start)}〜${dateText(end)}`
  return start === end
    ? `${e.startTime}〜${e.endTime}`
    : `${dateText(start)} ${e.startTime}〜${dateText(end)} ${e.endTime}`
}
