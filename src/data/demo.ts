import { initialColorPresets } from '../logic/color.ts'
import { initialShiftPresets } from '../logic/shift.ts'
import type { AllData } from '../logic/types.ts'
import { applyLocal, makeActions } from './core.ts'
import type { Op, Snapshot, Store } from './core.ts'

/** 開発用。ログインせずに画面を試すための、メモリだけの保存先（公開版には入らない） */
export function openDemo(onChange: (s: Snapshot) => void): Store {
  const data: AllData = { shiftPresets: initialShiftPresets(), assignPresets: [], colorPresets: initialColorPresets(), days: [], events: [] }
  const emit = () => onChange({ data: { ...data }, pending: false, synced: true })
  emit()
  const write = (ops: Op[]) => {
    applyLocal(data, ops)
    emit()
  }
  return { ...makeActions(data, write), close: () => {} }
}
