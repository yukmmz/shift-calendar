import { useRef, useState } from 'react'
import type { Kind, Store } from '../data/core.ts'
import { exportText, parseBackup } from '../logic/backup.ts'
import { today } from '../logic/date.ts'
import { dateText, NO_TITLE, repeatText, timeText } from '../logic/event.ts'
import { holiday } from '../logic/holiday.ts'
import { occurrences } from '../logic/repeat.ts'
import type { Occurrence, Scope } from '../logic/repeat.ts'
import { move } from '../logic/shift.ts'
import { alive, KEEP_DAYS, trashed } from '../logic/trash.ts'
import type { AllData, AssignPreset, Base, DateStr, ShiftPreset } from '../logic/types.ts'
import { InstallGuide } from './InstallGuide.tsx'
import { paint, Sheet, useDraft } from './parts.tsx'

interface DayProps {
  data: AllData
  date: DateStr
  onMove: (n: number) => void
  onTab: (t: 'shift' | 'assign' | 'event') => void
  onEdit: (o: Occurrence) => void
  onClose: () => void
}
export function DaySheet({ data, date, onMove, onTab, onEdit, onClose }: DayProps) {
  const rec = data.days.find((d) => d.id === date)
  const shift = data.shiftPresets.find((p) => p.id === rec?.shiftIds[0])
  const title = (
    <>
      <button aria-label="前の日" onClick={() => onMove(-1)}>
        ‹
      </button>
      <b className="mid">
        {dateText(date)}
        {holiday(date) && <small className="hol">{holiday(date)}</small>}
      </b>
      <button aria-label="次の日" onClick={() => onMove(1)}>
        ›
      </button>
    </>
  )
  return (
    <Sheet title={title} onClose={onClose}>
      <h2>シフト</h2>
      <button className="row" onClick={() => onTab('shift')}>
        {shift ? (
          <>
            <strong className="big" style={paint(shift.color)}>
              {shift.name}
            </strong>
            <span>{shift.start && shift.end && `${shift.start}〜${shift.end < shift.start ? '翌' : ''}${shift.end}`}</span>
          </>
        ) : (
          <span>なし（タップして入力）</span>
        )}
      </button>
      <h2>割り当て・メモ</h2>
      <button className="row" onClick={() => onTab('assign')}>
        <span>
          {rec?.assigns.length ? (
            <span className="chips">
              {rec.assigns.map((a, i) => (
                <i key={i} style={paint(a.color)}>
                  {a.name}
                </i>
              ))}
            </span>
          ) : (
            !rec?.memo && 'なし（タップして入力）'
          )}
          {rec?.memo && <span className="pre">{rec.memo}</span>}
        </span>
      </button>
      <h2>予定</h2>
      {occurrences(data.events, date, date).map((o) => (
        <button className="row" key={`${o.event.id}/${o.start}`} onClick={() => onEdit(o)}>
          <i style={{ background: o.event.color }} />
          <span>
            {o.event.title || NO_TITLE}
            <small>
              {[timeText(o.event, o.start, o.end), o.event.repeat && repeatText(o.event.repeat, o.event.startDate), o.event.location]
                .filter(Boolean)
                .join('・')}
            </small>
            {o.event.memo && <small className="pre">{o.event.memo}</small>}
          </span>
        </button>
      ))}
      <div className="go">
        <button className="m" onClick={() => onTab('event')}>
          予定を追加
        </button>
      </div>
    </Sheet>
  )
}

export function ScopeSheet({ verb, oneOk, onPick, onClose }: { verb: string; oneOk: boolean; onPick: (s: Scope) => void; onClose: () => void }) {
  const list: [Scope, string][] = [
    ['one', 'この日だけ'],
    ['following', 'この日以降'],
    ['all', 'すべて'],
  ]
  return (
    <Sheet title={<b>繰り返しの予定を{verb}</b>} onClose={onClose}>
      {list
        .filter(([k]) => oneOk || k !== 'one')
        .map(([k, l]) => (
          <button className="row" key={k} onClick={() => onPick(k)}>
            {l}
          </button>
        ))}
    </Sheet>
  )
}

type PresetKind = 'shiftPresets' | 'assignPresets'
type Preset = AssignPreset & Partial<Pick<ShiftPreset, 'start' | 'end'>>
export function PresetSheet({ kind, data, store, onClose }: { kind: PresetKind; data: AllData; store: Store; onClose: () => void }) {
  const list: Preset[] = alive<Preset>(data[kind]).sort((a, b) => a.order - b.order)
  const isShift = kind === 'shiftPresets'
  const add = () => {
    const base = {
      id: crypto.randomUUID(),
      name: '新規',
      color: '#5b7fa6',
      hidden: false,
      order: Math.max(-1, ...list.map((p) => p.order)) + 1,
      updatedAt: 0,
      deletedAt: null,
    }
    if (isShift) store.save('shiftPresets', { ...base, start: '', end: '' })
    else store.save('assignPresets', base)
  }
  return (
    <Sheet title={<b>{isShift ? 'シフト' : '割り当て'}のボタン</b>} onClose={onClose}>
      {list.map((p, i) => (
        <PresetRow
          key={p.id}
          p={p}
          first={i === 0}
          last={i === list.length - 1}
          onPatch={(part) => store.patch(kind, p.id, part)}
          onMove={(n) => store.save(kind, ...(move(list, i, i + n) as ShiftPreset[]))}
          onTrash={() => store.trash(kind, p)}
        />
      ))}
      <div className="go">
        <button className="m" onClick={add}>
          ボタンを追加
        </button>
      </div>
    </Sheet>
  )
}

interface RowProps {
  p: Preset
  first: boolean
  last: boolean
  onPatch: (part: Partial<ShiftPreset>) => void
  onMove: (n: number) => void
  onTrash: () => void
}
function PresetRow({ p, first, last, onPatch, onMove, onTrash }: RowProps) {
  const color = useDraft(p.color, (v) => onPatch({ color: v }))
  const name = useDraft(p.name, (v) => onPatch({ name: v.trim() || '新規' }))
  const start = useDraft(p.start ?? '', (v) => onPatch({ start: v }))
  const end = useDraft(p.end ?? '', (v) => onPatch({ end: v }))
  return (
    <div className={p.hidden ? 'pr hid' : 'pr'}>
      <div>
        <input type="color" aria-label="色" {...color} />
        <input aria-label="名前" {...name} />
        <button aria-label="上へ" disabled={first} onClick={() => onMove(-1)}>
          ↑
        </button>
        <button aria-label="下へ" disabled={last} onClick={() => onMove(1)}>
          ↓
        </button>
      </div>
      <div>
        {p.start === undefined ? (
          <span className="gap" />
        ) : (
          <>
            <input type="time" aria-label="開始" {...start} />
            <input type="time" aria-label="終了" {...end} />
          </>
        )}
        <button onClick={() => onPatch({ hidden: !p.hidden })}>{p.hidden ? '表示' : '隠す'}</button>
        <button onClick={onTrash}>削除</button>
      </div>
    </div>
  )
}

export function MenuSheet({ data, store, onLeave, onClose }: { data: AllData; store: Store; onLeave: () => void; onClose: () => void }) {
  const [page, setPage] = useState<'' | 'trash' | 'install'>('')
  const [note, setNote] = useState('')
  const file = useRef<HTMLInputElement>(null)

  const download = () => {
    const url = URL.createObjectURL(new Blob([exportText(data)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `shift-calendar-${today()}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  const load = async (f: File) => {
    try {
      const d = parseBackup(await f.text())
      if (!confirm(`予定${d.events.length}件、${d.days.length}日分の記録を読み込みます。同じ日・同じ予定は、ファイルの内容で上書きされます。`)) return
      store.importAll(d)
      setNote('読み込みました')
    } catch (e) {
      setNote((e as Error).message)
    }
  }

  if (page === 'install') {
    return (
      <Sheet title={<b>ホーム画面に追加</b>} onClose={onClose}>
        <InstallGuide />
      </Sheet>
    )
  }
  if (page === 'trash') {
    const kinds: [Kind, string][] = [
      ['events', '予定'],
      ['shiftPresets', 'シフトのボタン'],
      ['assignPresets', '割り当てのボタン'],
    ]
    const items = kinds
      .flatMap(([kind, label]) => trashed<Base>(data[kind]).map((item) => ({ kind, label, item: item as Base & { title?: string; name?: string; startDate?: string } })))
      .sort((a, b) => b.item.deletedAt! - a.item.deletedAt!)
    return (
      <Sheet title={<b>ゴミ箱</b>} onClose={onClose}>
        <p className="note">消したものは{KEEP_DAYS}日間ここに残ります。</p>
        {items.map(({ kind, label, item }) => (
          <div className="row" key={`${kind}/${item.id}`}>
            <span>
              {(kind === 'events' ? item.title : item.name) || NO_TITLE}
              <small>
                {label}
                {item.startDate && `・${dateText(item.startDate)}`}
              </small>
            </span>
            <button className="link" onClick={() => store.restore(kind, item)}>
              元に戻す
            </button>
          </div>
        ))}
        {!items.length && <p className="note">空です。</p>}
      </Sheet>
    )
  }
  return (
    <Sheet title={<b>メニュー</b>} onClose={onClose}>
      <button className="row" onClick={() => setPage('trash')}>
        ゴミ箱
      </button>
      <button className="row" onClick={download}>
        全データをファイルに書き出す
      </button>
      <button className="row" onClick={() => file.current!.click()}>
        ファイルから読み込む
      </button>
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void load(f)
        }}
      />
      <button className="row" onClick={() => setPage('install')}>
        ホーム画面に追加する方法
      </button>
      <button className="row" onClick={onLeave}>
        ログアウト
      </button>
      {note && (
        <p className="note" role="status">
          {note}
        </p>
      )}
    </Sheet>
  )
}
