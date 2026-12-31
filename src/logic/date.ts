import type { DateStr } from './types.ts'

const DAY_MS = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')

/** 日付の通し番号。UTC で計算するので夏時間の影響を受けない */
export const toNum = (s: DateStr): number => {
  const [y, m, d] = s.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / DAY_MS
}
export const fromNum = (n: number): DateStr => new Date(n * DAY_MS).toISOString().slice(0, 10)
export const addDays = (s: DateStr, n: number): DateStr => fromNum(toNum(s) + n)
export const diffDays = (a: DateStr, b: DateStr): number => toNum(b) - toNum(a)
/** 0=日 */
export const weekday = (s: DateStr): number => (((toNum(s) + 4) % 7) + 7) % 7
export const parts = (s: DateStr) => {
  const [y, m, d] = s.split('-').map(Number)
  return { y, m, d }
}
/** 端末の時間帯での今日 */
export const today = (now = new Date()): DateStr =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

export const isDate = (s: unknown): s is DateStr =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromNum(toNum(s)) === s

/** 月カレンダーに並べる日（週の始まりは日曜、前後の月を含む） */
export const monthGrid = (ym: string): DateStr[] => {
  const first = `${ym}-01`
  const { y, m } = parts(first)
  const last = Date.UTC(y, m, 0) / DAY_MS
  const from = toNum(first) - weekday(first)
  const to = last + 6 - weekday(fromNum(last))
  return Array.from({ length: to - from + 1 }, (_, i) => fromNum(from + i))
}
