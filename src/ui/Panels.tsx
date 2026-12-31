import type { Store } from '../data/core.ts'
import { addAssign, removeAssign } from '../logic/shift.ts'
import { alive } from '../logic/trash.ts'
import type { AllData, DateStr } from '../logic/types.ts'
import { paint, useDraft } from './parts.tsx'

/** 入力欄に並べるボタン。名前を付けていないものは出さない */
const visible = <T extends { name: string; hidden: boolean; order: number; deletedAt: number | null; id: string; updatedAt: number }>(l: T[]) =>
  alive(l)
    .filter((p) => !p.hidden && p.name)
    .sort((a, b) => a.order - b.order)

const Gear = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
  </svg>
)

interface ShiftProps {
  data: AllData
  onShift: (id: string | null) => void
  onSkip: () => void
  onImport: () => void
  onSettings: () => void
}
export const ShiftPanel = ({ data, onShift, onSkip, onImport, onSettings }: ShiftProps) => (
  <div className="ps">
    {visible(data.shiftPresets).map((p) => (
      <button key={p.id} style={paint(p.color)} onClick={() => onShift(p.id)}>
        {p.name}
      </button>
    ))}
    <button className="tool" onClick={() => onShift(null)}>
      消す
    </button>
    <button className="tool" onClick={onSkip}>
      飛ばす
    </button>
    <button className="tool" aria-label="まとめて入れる" onClick={onImport}>
      まとめて
      <br />
      入れる
    </button>
    <button className="tool" aria-label="設定" onClick={onSettings}>
      <Gear />
    </button>
  </div>
)

export function AssignPanel({ data, store, date, onSettings }: { data: AllData; store: Store; date: DateStr; onSettings: () => void }) {
  const assigns = data.days.find((d) => d.id === date)?.assigns ?? []
  return (
    <>
      <div className="ps">
        {visible(data.assignPresets).map((p) => (
          <button key={p.id} style={paint(p.color)} onClick={() => store.day(date, (d) => addAssign(d, p))}>
            {p.name}
          </button>
        ))}
        {alive(data.assignPresets).length ? (
          <button className="tool" aria-label="設定" onClick={onSettings}>
            <Gear />
          </button>
        ) : (
          <button className="tool" onClick={onSettings}>
            ボタンを作る
          </button>
        )}
      </div>
      <div className="chips">
        {assigns.length
          ? assigns.map((a, i) => (
              <button key={i} style={paint(a.color)} aria-label={`${a.name}を外す`} onClick={() => store.day(date, (d) => removeAssign(d, i))}>
                {a.name}&nbsp;×
              </button>
            ))
          : 'ボタンを押すと、ここに並びます'}
      </div>
      <Memo key={date} data={data} store={store} date={date} />
    </>
  )
}

function Memo({ data, store, date }: { data: AllData; store: Store; date: DateStr }) {
  const memo = data.days.find((d) => d.id === date)?.memo ?? ''
  const draft = useDraft(memo, (v) => store.day(date, (d) => ({ ...d, memo: v })))
  return <textarea className="memo" rows={3} placeholder="メモ" aria-label="メモ" {...draft} />
}
