import type { Backup } from '../logic/backup.ts'
import type { Change } from '../logic/repeat.ts'
import { initialColorPresets } from '../logic/color.ts'
import { emptyDay, initialShiftPresets } from '../logic/shift.ts'
import type { AllData, Base, DateStr, DayRecord } from '../logic/types.ts'

export type Kind = keyof AllData
export const KINDS: Kind[] = ['shiftPresets', 'assignPresets', 'colorPresets', 'days', 'events']
export type Op = { kind: Kind; item: Base; drop?: boolean }

export interface Snapshot {
  data: AllData
  /** サーバーへまだ送れていない変更がある */
  pending: boolean
  /** サーバーの内容を一度は受け取った（圏外で起動した直後は false） */
  synced: boolean
}

/** 手元の写しに書き込みを反映する。続けて押しても、前の変更を踏まえて次を書けるようにする */
export function applyLocal(data: AllData, ops: Op[]) {
  for (const { kind, item, drop } of ops) {
    const rest = (data[kind] as Base[]).filter((x) => x.id !== item.id)
    ;(data[kind] as Base[]) = drop ? rest : [...rest, item]
  }
}

const added = (b: Backup): Op[] => KINDS.flatMap((kind) => b.data[kind].map((item) => ({ kind, item })))

/** 画面から使う操作。write が実際の保存先（Firestore か、開発用のメモリ） */
export const makeActions = (data: AllData, write: (ops: Op[]) => void) => {
  const put = (kind: Kind, items: Base[]) => write(items.map((item) => ({ kind, item })))
  return {
    save: <K extends Kind>(kind: K, ...items: AllData[K][number][]) => put(kind, items),
    /** 最新の内容に一部だけ上書きする */
    patch: <K extends Kind>(kind: K, id: string, part: Partial<AllData[K][number]>) => {
      const cur = (data[kind] as Base[]).find((x) => x.id === id)
      if (cur) put(kind, [{ ...cur, ...part }])
    },
    day: (date: DateStr, fn: (d: DayRecord) => DayRecord) =>
      put('days', [fn(data.days.find((d) => d.id === date) ?? emptyDay(date))]),
    trash: (kind: Kind, item: Base) => put(kind, [{ ...item, deletedAt: Date.now() }]),
    restore: (kind: Kind, item: Base) => put(kind, [{ ...item, deletedAt: null }]),
    /** 予定の変更・削除の結果（repeat.ts）をまとめて反映する */
    apply: (c: Change) => put('events', [...c.save, ...c.trash.map((x) => ({ ...x, deletedAt: Date.now() }))]),
    /** バックアップを今のデータに足す。同じ id は上書きし、ファイルに無いものは残す */
    merge: (b: Backup) => write(added(b)),
    /** バックアップの時の状態に戻す。ファイルに無いものはゴミ箱へ。日の記録はゴミ箱に出せないので消す */
    replace: (b: Backup) => {
      const now = Date.now()
      const extra = KINDS.flatMap((kind) => {
        // v0.1.0 のファイルには予定の色が無い。今の色まで消すと選べる色が無くなるので残す
        if (kind === 'colorPresets' && !b.data.colorPresets.length) return []
        const ids = new Set(b.data[kind].map((x) => x.id))
        return (data[kind] as Base[])
          .filter((x) => !ids.has(x.id) && x.deletedAt === null && !b.broken.includes(`${kind}/${x.id}`))
          .map((x): Op => (kind === 'days' ? { kind, item: x, drop: true } : { kind, item: { ...x, deletedAt: now } }))
      })
      write([...added(b), ...extra])
    },
    /** 全データを消し、初めて使うときのボタンと色だけに戻す */
    wipe: () =>
      write([
        ...KINDS.flatMap((kind) => (data[kind] as Base[]).map((item): Op => ({ kind, item, drop: true }))),
        ...initialShiftPresets().map((item): Op => ({ kind: 'shiftPresets', item })),
        ...initialColorPresets().map((item): Op => ({ kind: 'colorPresets', item })),
      ]),
  }
}
export type Store = ReturnType<typeof makeActions> & { close: () => void }
