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

interface ShiftProps {
  data: AllData
  onShift: (id: string | null) => void
  onSkip: () => void
  onSettings: () => void
}
export const ShiftPanel = ({ data, onShift, onSkip, onSettings }: ShiftProps) => (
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
    <button className="tool" onClick={onSettings}>
      設定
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
        <button className="tool" onClick={onSettings}>
          {alive(data.assignPresets).length ? '設定' : 'ボタンを作る'}
        </button>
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
