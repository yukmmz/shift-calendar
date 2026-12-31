import { isDate } from './date.ts'
import type { AllData } from './types.ts'

const APP = 'shift-calendar'
const FORMAT = 1
const KEYS = ['shiftPresets', 'assignPresets', 'days', 'events'] as const

export const exportText = (data: AllData, now = new Date()): string =>
  JSON.stringify({ app: APP, format: FORMAT, exportedAt: now.toISOString(), data }, null, 1)

type Rec = Record<string, unknown>
const isRec = (x: unknown): x is Rec => typeof x === 'object' && x !== null && !Array.isArray(x)
const str = (...v: unknown[]) => v.every((x) => typeof x === 'string')
const color = (x: unknown) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x)
const base = (x: Rec) =>
  str(x.id) &&
  x.id !== '' &&
  !(x.id as string).includes('/') &&
  typeof x.updatedAt === 'number' &&
  (x.deletedAt === null || typeof x.deletedAt === 'number')
const preset = (x: Rec) => str(x.name) && color(x.color) && typeof x.hidden === 'boolean' && typeof x.order === 'number'
const repeat = (r: unknown) =>
  r === null ||
  (isRec(r) &&
    ['daily', 'weekly', 'monthly', 'yearly'].includes(r.freq as string) &&
    Number.isInteger(r.interval) &&
    (r.interval as number) >= 1 &&
    Array.isArray(r.weekdays) &&
    (r.monthlyBy === 'date' || r.monthlyBy === 'weekday') &&
    (r.until === null || isDate(r.until)) &&
    (r.count === null || Number.isInteger(r.count)))

const CHECK: Record<(typeof KEYS)[number], (x: Rec) => boolean> = {
  shiftPresets: (x) => preset(x) && str(x.start, x.end),
  assignPresets: preset,
  days: (x) =>
    isDate(x.id) &&
    Array.isArray(x.shiftIds) &&
    str(...x.shiftIds) &&
    Array.isArray(x.assigns) &&
    x.assigns.every((a) => isRec(a) && str(a.name) && color(a.color)) &&
    str(x.memo),
  events: (x) =>
    str(x.title, x.startTime, x.endTime, x.location, x.memo) &&
    isDate(x.startDate) &&
    isDate(x.endDate) &&
    x.startDate <= x.endDate &&
    typeof x.allDay === 'boolean' &&
    color(x.color) &&
    repeat(x.repeat) &&
    Array.isArray(x.exDates) &&
    x.exDates.every(isDate),
}

/** 書き出したファイルを読む。1件でも壊れていれば、何も取り込まずエラーにする */
export function parseBackup(text: string): AllData {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    throw new Error('ファイルを読み取れませんでした')
  }
  if (!isRec(j) || j.app !== APP || !isRec(j.data)) throw new Error('このアプリで書き出したファイルではありません')
  if (j.format !== FORMAT) throw new Error('新しい版のアプリで書き出したファイルです。アプリを更新してください')
  for (const k of KEYS) {
    const list = j.data[k]
    if (!Array.isArray(list) || !list.every((x) => isRec(x) && base(x) && CHECK[k](x))) {
      throw new Error(`ファイルの中身が壊れています（${k}）`)
    }
  }
  return j.data as unknown as AllData
}
