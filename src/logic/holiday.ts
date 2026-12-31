import { addDays, fromNum, parts, toNum, weekday } from './date.ts'
import type { DateStr } from './types.ts'

const pad = (n: number) => String(n).padStart(2, '0')
/** 春分・秋分の日の近似式（1980〜2099年）。正式な日付は前年2月の官報で決まる */
const equinox = (y: number, base: number) => Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4))

function build(y: number): Map<DateStr, string> {
  const h = new Map<DateStr, string>()
  const on = (m: number, d: number, name: string) => h.set(`${y}-${pad(m)}-${pad(d)}`, name)
  /** 第 n 月曜日 */
  const monday = (m: number, n: number, name: string) => {
    const first = `${y}-${pad(m)}-01`
    h.set(addDays(first, ((8 - weekday(first)) % 7) + (n - 1) * 7), name)
  }
  on(1, 1, '元日')
  monday(1, 2, '成人の日')
  on(2, 11, '建国記念の日')
  on(2, 23, '天皇誕生日')
  on(3, equinox(y, 20.8431), '春分の日')
  on(4, 29, '昭和の日')
  on(5, 3, '憲法記念日')
  on(5, 4, 'みどりの日')
  on(5, 5, 'こどもの日')
  monday(7, 3, '海の日')
  on(8, 11, '山の日')
  monday(9, 3, '敬老の日')
  on(9, equinox(y, 23.2488), '秋分の日')
  monday(10, 2, 'スポーツの日')
  on(11, 3, '文化の日')
  on(11, 23, '勤労感謝の日')
  const base = [...h.keys()].sort()
  // 祝日が日曜なら、その後の最初の祝日でない日が休みになる
  for (const d of base) {
    if (weekday(d) !== 0) continue
    let s = addDays(d, 1)
    while (h.has(s)) s = addDays(s, 1)
    h.set(s, '振替休日')
  }
  // 祝日に挟まれた平日も休みになる
  for (const d of base) {
    const mid = addDays(d, 1)
    if (!h.has(mid) && base.includes(addDays(d, 2))) h.set(mid, '国民の休日')
  }
  return h
}

const cache = new Map<number, Map<DateStr, string>>()
/** 祝日の名前。今の祝日の決まりになった2022年より前は出さない */
export function holiday(d: DateStr): string | undefined {
  const { y } = parts(d)
  if (y < 2022 || y > 2099) return undefined
  if (!cache.has(y)) cache.set(y, build(y))
  return cache.get(y)!.get(d)
}

/** from〜to の祝日 */
export const holidays = (from: DateStr, to: DateStr): { date: DateStr; name: string }[] => {
  const out = []
  for (let n = toNum(from); n <= toNum(to); n++) {
    const date = fromNum(n)
    const name = holiday(date)
    if (name) out.push({ date, name })
  }
  return out
}
