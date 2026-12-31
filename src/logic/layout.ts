import { addDays, diffDays } from './date.ts'
import type { DateStr } from './types.ts'

export interface Bar {
  key: string
  title: string
  color: string
  start: DateStr
  end: DateStr
}
export interface Placed extends Bar {
  /** 0=日曜の列 */
  col: number
  span: number
  lane: number
}

/**
 * 1週間分の帯を段に並べる。rows は1マスに入る段数。
 * 入りきらない日は最後の段を「+n」に使い、more[列] に隠れた件数を返す
 */
export function layoutWeek(bars: Bar[], sunday: DateStr, rows: number): { shown: Placed[]; more: number[] } {
  const saturday = addDays(sunday, 6)
  const used: boolean[][] = []
  const placed: Placed[] = []
  for (const b of bars) {
    if (b.end < sunday || b.start > saturday) continue
    const col = Math.max(0, diffDays(sunday, b.start))
    const last = Math.min(6, diffDays(sunday, b.end))
    let lane = 0
    const free = (l: number) => {
      for (let c = col; c <= last; c++) if (used[l]?.[c]) return false
      return true
    }
    while (!free(lane)) lane++
    used[lane] ??= []
    for (let c = col; c <= last; c++) used[lane][c] = true
    placed.push({ ...b, col, span: last - col + 1, lane })
  }
  const cols = [0, 1, 2, 3, 4, 5, 6]
  const over = cols.map((c) => used.slice(rows).some((l) => l[c]))
  const covers = (p: Placed, c: number) => c >= p.col && c < p.col + p.span
  const shown = placed.filter(
    (p) => p.lane < rows - 1 || (p.lane === rows - 1 && !cols.some((c) => over[c] && covers(p, c))),
  )
  const more = cols.map((c) => placed.filter((p) => covers(p, c) && !shown.includes(p)).length)
  return { shown, more }
}
