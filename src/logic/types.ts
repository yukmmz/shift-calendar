/** 'YYYY-MM-DD'。端末の時間帯に左右されないよう、日付は文字列で持つ */
export type DateStr = string
/** 'HH:MM' */
export type TimeStr = string

/** 全データ共通。deletedAt（ミリ秒）が入っていればゴミ箱の中 */
export interface Base {
  id: string
  updatedAt: number
  deletedAt: number | null
}

/** シフトのボタン */
export interface ShiftPreset extends Base {
  name: string
  color: string
  start: TimeStr | ''
  end: TimeStr | ''
  hidden: boolean
  order: number
}

/** 割り当てのボタン。押すと決まった文字が入る */
export interface AssignPreset extends Base {
  name: string
  color: string
  hidden: boolean
  order: number
}

/** 予定の色。name は「仕事」などの項目名で、空でもよい */
export type ColorPreset = AssignPreset

/** 割り当ては文字と色を写して持つ。ボタンを後で変えても過去の記録は変わらない */
export interface Assign {
  name: string
  color: string
}

/** 1日分の記録。id は日付。shiftIds は今は最大1件だが、将来増やせるよう配列 */
export interface DayRecord extends Base {
  shiftIds: string[]
  assigns: Assign[]
  memo: string
}

export type Freq = 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface Repeat {
  freq: Freq
  /** n 日・週・月・年ごと */
  interval: number
  /** weekly の曜日（0=日）。空なら開始日の曜日 */
  weekdays: number[]
  /** monthly: 同じ日付か、第n曜日か */
  monthlyBy: 'date' | 'weekday'
  /** この日まで（含む） */
  until: DateStr | null
  /** この回数まで（除外した日も数える） */
  count: number | null
}

export interface CalEvent extends Base {
  title: string
  startDate: DateStr
  endDate: DateStr
  /** 選んだ ColorPreset。v0.1.0 で入れた予定には無い */
  colorId?: string
  /** 選んだときの色の写し。colorId の色が見つからないときに使う */
  color: string
  memo: string
  repeat: Repeat | null
  /** 「この日だけ」の削除・変更で除いた回の開始日 */
  exDates: DateStr[]
}

export interface AllData {
  shiftPresets: ShiftPreset[]
  assignPresets: AssignPreset[]
  colorPresets: ColorPreset[]
  days: DayRecord[]
  events: CalEvent[]
}
