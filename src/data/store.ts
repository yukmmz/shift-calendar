import { collection, doc, onSnapshot, writeBatch } from 'firebase/firestore'
import { initialColorPresets } from '../logic/color.ts'
import { initialShiftPresets } from '../logic/shift.ts'
import { expired } from '../logic/trash.ts'
import type { AllData, Base } from '../logic/types.ts'
import { applyLocal, KINDS, makeActions } from './core.ts'
import type { Kind, Op, Snapshot, Store } from './core.ts'
import { db } from './firebase.ts'

/** Firestore の1回の一括書き込みの上限は500件 */
const CHUNK = 400

export function openStore(uid: string, onChange: (s: Snapshot) => void, onError: (e: Error) => void): Store {
  const data: AllData = { shiftPresets: [], assignPresets: [], colorPresets: [], days: [], events: [] }
  const pending = new Set<Kind>()
  const loaded = new Set<Kind>()
  const synced = new Set<Kind>()
  let started = false
  const ref = (kind: Kind, id: string) => doc(db, 'users', uid, kind, id)
  const emit = () => {
    if (loaded.size < KINDS.length) return
    onChange({ data: { ...data }, pending: pending.size > 0, synced: synced.size === KINDS.length })
  }

  /**
   * 書き込み。画面にはすぐ反映される。圏外では通信が戻るまで Promise が終わらないので、
   * 待たずに、失敗だけ onError で受け取る
   */
  const write = (list: Op[]) => {
    if (!list.length) return
    const now = Date.now()
    const ops = list.map((o) => ({ ...o, item: { ...o.item, updatedAt: now } }))
    applyLocal(data, ops)
    for (let i = 0; i < ops.length; i += CHUNK) {
      const b = writeBatch(db)
      for (const { kind, item, drop } of ops.slice(i, i + CHUNK)) {
        if (drop) b.delete(ref(kind, item.id))
        else b.set(ref(kind, item.id), item)
      }
      b.commit().catch(onError)
    }
    emit()
  }

  /** 初回のボタン作成と、期限切れのゴミ箱の掃除。サーバーの内容が揃ってから1回だけ */
  const startUp = () => {
    if (started || synced.size < KINDS.length) return
    started = true
    if (!data.shiftPresets.length) write(initialShiftPresets().map((item) => ({ kind: 'shiftPresets', item })))
    if (!data.colorPresets.length) write(initialColorPresets().map((item) => ({ kind: 'colorPresets', item })))
    // 使われているシフトと色は、消すとその日や予定の表示も変わるので残す
    const inUse: Partial<Record<Kind, Set<string | undefined>>> = {
      shiftPresets: new Set(data.days.flatMap((d) => d.shiftIds)),
      colorPresets: new Set(data.events.map((e) => e.colorId)),
    }
    const now = Date.now()
    write(
      KINDS.flatMap((kind) =>
        expired<Base>(data[kind], now)
          .filter((x) => !inUse[kind]?.has(x.id))
          .map((item) => ({ kind, item, drop: true })),
      ),
    )
  }

  const stops = KINDS.map((kind) =>
    onSnapshot(
      collection(db, 'users', uid, kind),
      { includeMetadataChanges: true },
      (s) => {
        ;(data[kind] as unknown[]) = s.docs.map((d) => d.data())
        loaded.add(kind)
        if (!s.metadata.fromCache) synced.add(kind)
        if (s.metadata.hasPendingWrites) pending.add(kind)
        else pending.delete(kind)
        emit()
        startUp()
      },
      onError,
    ),
  )
  return { ...makeActions(data, write), close: () => stops.forEach((f) => f()) }
}
