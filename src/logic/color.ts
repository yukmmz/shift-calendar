import { alive } from './trash.ts'
import type { CalEvent, ColorPreset } from './types.ts'

/** 予定の色の候補。色を足すときは、まだ使っていないもの（消した色も除く）を上から選ぶ */
const COLORS = ['#d50000', '#039be5', '#f6bf26', '#0b8043', '#f4511e', '#8e24aa', '#e67c73', '#33b679', '#3f51b5', '#616161', '#7986cb']
const FIRST = 5

/** 初回に入れる色（赤・青・黄・緑・オレンジ）。id を固定し、2台で同時に初回起動しても重複させない */
export const initialColorPresets = (): ColorPreset[] =>
  COLORS.slice(0, FIRST).map((color, order) => ({ id: `initial-${order}`, name: '', color, hidden: false, order, updatedAt: 0, deletedAt: null }))

/** 選べる色。設定での並び順 */
export const colorList = (presets: ColorPreset[]): ColorPreset[] => alive(presets).sort((a, b) => a.order - b.order)

export const nextColor = (presets: ColorPreset[]): string =>
  COLORS.find((c) => !presets.some((p) => p.color === c)) ?? COLORS[0]

type Colored = Pick<CalEvent, 'color' | 'colorId'>
/** 予定に出す色と項目名。設定で色を変えると前の予定も変わり、設定から消した色はそのまま残る */
export function eventColor(e: Colored, presets: ColorPreset[]): { color: string; name: string } {
  const p = presets.find((x) => x.id === e.colorId)
  return { color: p?.color ?? e.color, name: p?.name ?? '' }
}

/** 新しい予定の色。前回使った色が消えていれば、一番上の色 */
export function firstColor(presets: ColorPreset[], lastId: string | null): Colored {
  const list = colorList(presets)
  const p = list.find((x) => x.id === lastId) ?? list[0]
  return p ? { colorId: p.id, color: p.color } : { color: COLORS[0] }
}
