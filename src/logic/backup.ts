import { isDate } from './date.ts'
import type { AllData } from './types.ts'

const APP = 'shift-calendar'
const FORMAT = 1
const KEYS = ['shiftPresets', 'assignPresets', 'colorPresets', 'days', 'events'] as const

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
  colorPresets: preset,
  days: (x) =>
    isDate(x.id) &&
    Array.isArray(x.shiftIds) &&
    str(...x.shiftIds) &&
    Array.isArray(x.assigns) &&
    x.assigns.every((a) => isRec(a) && str(a.name) && color(a.color)) &&
    str(x.memo),
  events: (x) =>
    str(x.title, x.memo) &&
    isDate(x.startDate) &&
    isDate(x.endDate) &&
    x.startDate <= x.endDate &&
    color(x.color) &&
    (x.colorId === undefined || str(x.colorId)) &&
    repeat(x.repeat) &&
    Array.isArray(x.exDates) &&
    x.exDates.every(isDate),
}

export interface Backup {
  data: AllData
  /** 書き出した日時（ミリ秒）。分からなければ null */
  at: number | null
  /** 壊れていて飛ばした記録（'種類/id'） */
  broken: string[]
}

/** 書き出したファイルを読む。壊れた記録だけを飛ばし、残りは復元できるようにする */
export function parseBackup(text: string): Backup {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    throw new Error('ファイルを読み取れませんでした')
  }
  if (!isRec(j) || j.app !== APP || !isRec(j.data)) throw new Error('このアプリのバックアップではありません')
  if (j.format !== FORMAT) throw new Error('新しい版のアプリで作ったバックアップです。アプリを更新してください')
  // v0.1.0 で書き出したファイルには予定の色が無い
  const all: Rec = { colorPresets: [], ...j.data }
  const broken: string[] = []
  const data: Rec = {}
  for (const k of KEYS) {
    const list = all[k]
    if (!Array.isArray(list)) throw new Error(`ファイルの中身が壊れています（${k}）`)
    data[k] = list.filter((x) => {
      const ok = isRec(x) && base(x) && CHECK[k](x)
      if (!ok) broken.push(`${k}/${isRec(x) ? x.id : ''}`)
      return ok
    })
  }
  const at = typeof j.exportedAt === 'string' ? Date.parse(j.exportedAt) : NaN
  return { data: data as unknown as AllData, at: Number.isNaN(at) ? null : at, broken }
}
