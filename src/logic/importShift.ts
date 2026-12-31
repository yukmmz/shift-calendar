import { monthGrid, parts, weekday } from './date.ts'
import { emptyDay } from './shift.ts'
import type { DateStr, DayRecord } from './types.ts'

/** 取り込む1日分。id が null なら読めなかった日で、raw は読めたままの文字 */
export interface Read {
  id: string | null
  raw: string
}
/** 取り込む内容。外部 AI の答えは日付の数字、スクショはカレンダーの何週目・何曜日かで場所を持つ */
export interface Source {
  /** 書かれていた年月。分からなければ null */
  ym: string | null
  days?: Map<number, Read>
  cells?: { week: number; col: number; read: Read }[]
  /** スクショの日付の数字から分かった、1日の曜日 */
  first?: number | null
}
type Named = { id: string; name: string }

export const plain = (s: string) => s.normalize('NFKC').replace(/\s/g, '')
export const findShift = (name: string, list: Named[]): Read => ({
  id: (plain(name) && list.find((p) => plain(p.name) === plain(name))?.id) || null,
  raw: name,
})

export const promptText = (names: string[]): string =>
  `添付した画像は、1か月分の勤務シフトのカレンダーです。各日に書かれたシフトの名前を読み取り、JSON だけを答えてください。

シフトの名前は、次のどれかです。
${names.map((n) => `- ${n}`).join('\n')}

決まり:
- 名前は上の一覧と同じ文字で書く。
- 色ではなく、書かれた文字で判断する。
- はっきり読めない日と、一覧に無い名前の日は、推測せず "？" にする。
- シフトが書かれていない日は入れない。
- 薄い字で書かれた前の月・次の月の日付は入れない。
- month は、画像の見出しにある年と月にする。

答えの形（日付と名前は例）:
{"month":"2026-12","shifts":{"2026-12-01":"${names[0] ?? '日'}","2026-12-02":"？"}}`

const BAD = '答えを読み取れませんでした。外部 AI の答えを、{ から } まで全部貼り付けてください。'
/** 外部 AI の答えを読む。前後の文やコードの囲みが付いていてもよい */
export function parseAnswer(text: string, list: Named[]): Source {
  const body = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  let json: unknown
  try {
    json = JSON.parse(body.replace(/[“”]/g, '"').replace(/,(\s*})/g, '$1'))
  } catch {
    throw new Error(BAD)
  }
  const { month, shifts } = (json ?? {}) as { month?: unknown; shifts?: unknown }
  if (!shifts || typeof shifts !== 'object' || Array.isArray(shifts)) throw new Error(BAD)
  const keys = Object.keys(shifts)
  const m = /^(\d{4})\D(\d{1,2})/.exec(typeof month === 'string' ? month : (keys[0] ?? ''))
  const ym = m && +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}-${m[2].padStart(2, '0')}` : null
  const days = new Map<number, Read>()
  for (const [key, value] of Object.entries(shifts)) {
    const n = key.match(/\d+/g)?.map(Number) ?? []
    const day = n[n.length - 1]
    // 前後の月の日が混じっていたら捨てる
    if (!(day >= 1 && day <= 31) || (ym && n.length > 1 && n[n.length - 2] !== +ym.slice(5))) continue
    if (typeof value === 'string' && value.trim()) days.set(day, findShift(value, list))
  }
  if (!days.size) throw new Error('答えの中に、シフトの入った日がありませんでした。')
  return { ym, days }
}

/** その月の日付に当てはめる。lost は月に収まらなかった数 */
export function placeIn(src: Source, ym: string): { reads: Map<DateStr, Read>; lost: number; fits: boolean } {
  const reads = new Map<DateStr, Read>()
  const grid = monthGrid(ym)
  const all: [DateStr | undefined, Read][] = src.cells
    ? src.cells.map((c) => [grid[c.week * 7 + c.col], c.read])
    : [...(src.days ?? [])].map(([d, read]) => [grid.find((x) => x.startsWith(ym) && parts(x).d === d), read])
  for (const [date, read] of all) if (date?.startsWith(ym)) reads.set(date, read)
  return { reads, lost: all.length - reads.size, fits: src.first == null || src.first === weekday(`${ym}-01`) }
}

/** 保存する日の記録。シフトが変わる日だけで、割り当てとメモはそのまま残す */
export function changed(reads: Map<DateStr, Read>, days: DayRecord[]): DayRecord[] {
  const now = new Map(days.map((d) => [d.id, d]))
  return [...reads].flatMap(([date, { id }]) => {
    const day = now.get(date) ?? emptyDay(date)
    return id && day.shiftIds[0] !== id ? [{ ...day, shiftIds: [id] }] : []
  })
}
