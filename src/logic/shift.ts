import { addDays } from './date.ts'
import type { AssignPreset, DateStr, DayRecord, ShiftPreset } from './types.ts'

export const emptyDay = (date: DateStr): DayRecord => ({
  id: date,
  shiftIds: [],
  assigns: [],
  memo: '',
  updatedAt: 0,
  deletedAt: null,
})

/** シフトのボタンを押した結果。null は「消す」。必ず次の日へ進む（月末なら翌月1日） */
export function enterShift(day: DayRecord, shiftId: string | null): { day: DayRecord; next: DateStr } {
  return { day: { ...day, shiftIds: shiftId ? [shiftId] : [] }, next: addDays(day.id, 1) }
}

/** 割り当てのボタンを押した結果。何個でも足せて、日は進まない */
export const addAssign = (day: DayRecord, p: Pick<AssignPreset, 'name' | 'color'>): DayRecord => ({
  ...day,
  assigns: [...day.assigns, { name: p.name, color: p.color }],
})

export const removeAssign = (day: DayRecord, index: number): DayRecord => ({
  ...day,
  assigns: day.assigns.filter((_, i) => i !== index),
})

/** 並べ替え。order を 0 から振り直す */
export function move<T extends { order: number }>(list: T[], from: number, to: number): T[] {
  const a = [...list].sort((x, y) => x.order - y.order)
  if (to < 0 || to >= a.length) return a
  a.splice(to, 0, ...a.splice(from, 1))
  return a.map((x, order) => ({ ...x, order }))
}

/** 背景色の上で読みやすい文字色 */
export function textOn(color: string): string {
  const v = [1, 3, 5].map((i) => {
    const x = parseInt(color.slice(i, i + 2), 16) / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] > 0.36 ? '#1f1f1f' : '#ffffff'
}

// TODO: [ASSUMPTION] 勤務の時刻は未確認なので空にしておき、設定で入れてもらう
const FIRST: [string, string][] = [
  ['日', '#e2683f'],
  ['日2', '#d58b4f'],
  ['居残り', '#3a7d59'],
  ['遅出', '#5fbf98'],
  ['休み', '#d2d2d2'],
  ['準夜', '#64bedc'],
  ['深夜', '#284bac'],
  ['日1', '#dfb27c'],
  ['10遅', '#87bd9d'],
  ['年休', '#808080'],
]
/** 初回に入れるシフトのボタン。id を固定し、2台で同時に初回起動しても重複させない */
export const initialShiftPresets = (): ShiftPreset[] =>
  FIRST.map(([name, color], order) => ({
    id: `initial-${order}`,
    name,
    color,
    start: '',
    end: '',
    hidden: false,
    order,
    updatedAt: 0,
    deletedAt: null,
  }))
