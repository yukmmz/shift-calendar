import { diffDays, isDate } from '../../src/logic/date.ts'
import { Changed } from './firestore.ts'
import { ApiError, invalid } from './http.ts'

export type Body = Record<string, unknown>

const MAX_RANGE = 366
// TODO: [ASSUMPTION] メモの長さの上限（文字）。アプリの画面には上限が無い
const MAX_NOTE = 2000
// TODO: [ASSUMPTION] 変更がぶつかったときにやり直す回数
const TRIES = 4

/** 日本時間の RFC 3339（秒まで） */
export const jst = (t: string) => `${new Date(Date.parse(t) + 9 * 3600_000).toISOString().slice(0, 19)}+09:00`
/** Firestore の更新時刻をマイクロ秒の整数にする。古い版のアプリや圏外からの書き込みでも必ず増える */
export const versionOf = (updateTime: string) => {
  const [, sec, frac = ''] = /^(.+?)(?:\.(\d+))?Z$/.exec(updateTime)!
  return Date.parse(`${sec}Z`) * 1000 + Number(frac.padEnd(6, '0').slice(0, 6))
}

/** ?from=&to= を確かめる。両端を含む */
export function rangeOf(q: URLSearchParams): { from: string; to: string } {
  const from = q.get('from')
  const to = q.get('to')
  if (!isDate(from)) throw invalid('from must be a valid YYYY-MM-DD date', { field: 'from' })
  if (!isDate(to)) throw invalid('to must be a valid YYYY-MM-DD date', { field: 'to' })
  const n = diffDays(from, to) + 1
  if (n < 1) throw invalid('from must not be after to')
  if (n > MAX_RANGE) throw invalid(`the range must be ${MAX_RANGE} days or less`)
  return { from, to }
}

/** undefined は今のメモを残す。null は消す */
export function noteOf(x: unknown): string | undefined {
  const note = x === null ? '' : x
  if (note === undefined || (typeof note === 'string' && note.length <= MAX_NOTE)) return note
  throw invalid(`note must be a string of ${MAX_NOTE} characters or less, or null`)
}
/** undefined は確かめない。0 は「まだ無い」 */
export function expectedOf(x: unknown): number | undefined {
  const v = x === null ? 0 : x
  if (v === undefined || (Number.isSafeInteger(v) && (v as number) >= 0)) return v as number | undefined
  throw invalid('expectedVersion must be an integer of 0 or more, or null')
}

/** 読んだ後に別の変更が入ったら、読み直してやり直す */
export async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (!(e instanceof Changed)) throw e
      if (i === TRIES) throw new ApiError(409, 'conflict', 'the calendar is being changed, try again')
    }
  }
}
