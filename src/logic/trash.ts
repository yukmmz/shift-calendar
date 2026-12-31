import type { Base } from './types.ts'

export const KEEP_DAYS = 30
const KEEP_MS = KEEP_DAYS * 86_400_000

export const alive = <T extends Base>(list: T[]): T[] => list.filter((x) => x.deletedAt === null)
/** ゴミ箱の中身。新しく消した順 */
export const trashed = <T extends Base>(list: T[]): T[] =>
  list.filter((x) => x.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!)
/** 期限が切れ、完全に消してよいもの */
export const expired = <T extends Base>(list: T[], now: number): T[] =>
  list.filter((x) => x.deletedAt !== null && now - x.deletedAt >= KEEP_MS)
