import { useEffect, useRef, useState } from 'react'
import type { Snapshot, Store } from '../data/core.ts'
import { eventColor, firstColor } from '../logic/color.ts'
import { addDays, parts, today as readToday } from '../logic/date.ts'
import { dateText, newEvent, problem } from '../logic/event.ts'
import { editEvent, removeEvent } from '../logic/repeat.ts'
import type { Occurrence, Scope } from '../logic/repeat.ts'
import { enterShift } from '../logic/shift.ts'
import type { CalEvent, ColorPreset, DateStr } from '../logic/types.ts'
import { Calendar } from './Calendar.tsx'
import { EventForm } from './EventForm.tsx'
import { ImportPage } from './Import.tsx'
import { MonthPicker } from './MonthPicker.tsx'
import { AssignPanel, ShiftPanel } from './Panels.tsx'
import { ColorSheet, ConfirmDelete, DayInfo, MenuSheet, PresetSheet, ScopeSheet } from './Sheets.tsx'

type Tab = 'shift' | 'assign' | 'event'
type Open = '' | 'month' | 'day' | 'menu' | 'shiftPresets' | 'assignPresets' | 'color' | 'colorPresets' | 'askSave' | 'askDelete' | 'import'
const TABS: [Tab, string][] = [
  ['shift', 'シフト'],
  ['assign', '割り当て'],
  ['event', '予定'],
]
// TODO: [ASSUMPTION] ダブルタップとみなす間隔（ミリ秒）
const DOUBLE = 350

/** 編集中の予定。old と occ は、すでにある予定を開いたときの元の内容とその回の開始日 */
interface Editing {
  ev: CalEvent
  first: CalEvent
  old: CalEvent | null
  occ: DateStr
}
/** 前回使った予定の色。端末ごとに覚える */
const COLOR_KEY = 'shift-calendar-color'
const blank = (date: DateStr, colors: ColorPreset[]): Editing => {
  const ev = newEvent(date, firstColor(colors, localStorage.getItem(COLOR_KEY)))
  return { ev, first: ev, old: null, occ: '' }
}

const dirty = ({ ev, first }: Editing) => JSON.stringify(ev) !== JSON.stringify(first)
/** 書きかけの予定の控え。スマホが裏のアプリを終わらせても続きから書けるようにする */
const DRAFT_KEY = 'shift-calendar-draft'
const readDraft = (): Editing | null => {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null')
  } catch {
    return null
  }
}

export function Main({ store, snap, onLeave }: { store: Store; snap: Snapshot; onLeave: () => void }) {
  const { data } = snap
  const [today, setToday] = useState(readToday)
  const [draft] = useState(readDraft)
  const [sel, setSel] = useState(draft?.ev.startDate ?? today)
  const [ym, setYm] = useState(sel.slice(0, 7))
  const [tab, setTab] = useState<Tab | ''>(draft ? 'event' : '')
  const [open, setOpen] = useState<Open>('')
  const [undo, setUndo] = useState<{ date: DateStr; shiftIds: string[] }[]>([])
  const [edit, setEdit] = useState<Editing>(() => draft ?? blank(today, data.colorPresets))
  const [error, setError] = useState('')
  /** 詳細で横にずらして削除しようとしている予定 */
  const [del, setDel] = useState<Occurrence | null>(null)

  // 日付が変わった後にアプリへ戻ったとき、「今日」の印を直す
  useEffect(() => {
    const f = () => setToday(readToday())
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [])

  useEffect(() => {
    if (tab === 'event' && dirty(edit)) localStorage.setItem(DRAFT_KEY, JSON.stringify(edit))
    else localStorage.removeItem(DRAFT_KEY)
  }, [tab, edit])

  const go = (d: DateStr) => {
    setSel(d)
    setYm(d.slice(0, 7))
  }
  /** 書きかけの予定を捨ててよいか */
  const mayDrop = () => tab !== 'event' || !dirty(edit) || confirm('入力中の予定を破棄しますか？')

  const openTab = (t: Tab) => {
    if (!mayDrop()) return
    setOpen('')
    setError('')
    if (tab === t && !open) return setTab('')
    // 別の月を見ているときは、見えている月の1日から始める
    const from = !tab && !open && sel.slice(0, 7) !== ym ? `${ym}-01` : sel
    setSel(from)
    if (t === 'event') setEdit(blank(from, data.colorPresets))
    setTab(t)
  }
  /** 最後に日付を押した時刻と、それで日付の位置が動いたか（詳細が開いた・月が変わった） */
  const tap = useRef({ at: 0, moved: false })
  const quick = () => Date.now() - tap.current.at < DOUBLE
  const pick = (d: DateStr) => {
    if (!tab) {
      // 位置が動いた直後の2回目は別の日付に当たりうるので、1回目に押した日のダブルタップとみなす
      if (open === 'day' && quick() && (tap.current.moved || d === sel)) return openTab('event')
      tap.current = { at: Date.now(), moved: open !== 'day' || d.slice(0, 7) !== ym }
      setOpen('day')
    }
    go(d)
  }
  /** 別の月を見る。入力中なら、その月の1日を選ぶ */
  const show = (to: string) => (tab ? pick(`${to}-01`) : setYm(to))
  const month = (n: number) => {
    const { y, m } = parts(`${ym}-01`)
    show(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7))
  }

  const remember = () =>
    setUndo([...undo.slice(-199), { date: sel, shiftIds: data.days.find((d) => d.id === sel)?.shiftIds ?? [] }])
  const shift = (id: string | null) => {
    remember()
    store.day(sel, (d) => enterShift(d, id).day)
    go(addDays(sel, 1))
  }
  const skip = () => {
    remember()
    go(addDays(sel, 1))
  }
  const back = () => {
    const u = undo.at(-1)
    if (!u) return
    setUndo(undo.slice(0, -1))
    const now = data.days.find((d) => d.id === u.date)?.shiftIds ?? []
    if (now.join() !== u.shiftIds.join()) store.day(u.date, (d) => ({ ...d, shiftIds: u.shiftIds }))
    go(u.date)
  }

  const editOcc = ({ event, start, end }: Occurrence) => {
    const ev = { ...event, startDate: start, endDate: end }
    setEdit({ ev, first: ev, old: event, occ: start })
    setError('')
    setOpen('')
    setTab('event')
  }
  const done = (d: DateStr) => {
    setTab('')
    go(d)
    setOpen('day')
  }
  const save = (scope: Scope) => {
    const ev = { ...edit.ev, title: edit.ev.title.trim() }
    if (edit.old) store.apply(editEvent(edit.old, ev, edit.occ, scope, crypto.randomUUID()))
    else store.save('events', { ...ev, id: crypto.randomUUID() })
    if (ev.colorId) localStorage.setItem(COLOR_KEY, ev.colorId)
    done(ev.startDate)
  }
  const remove = (scope: Scope) => {
    store.apply(removeEvent(edit.old!, edit.occ, scope))
    done(edit.occ)
  }
  const removeSwiped = (scope: Scope) => {
    store.apply(removeEvent(del!.event, del!.start, scope))
    setDel(null)
  }
  const trySave = () => {
    const p = problem(edit.ev)
    setError(p)
    if (p) return
    if (edit.old?.repeat) setOpen('askSave')
    else save('all')
  }

  return (
    <>
      <header>
        <button aria-label="メニュー" onClick={() => setOpen('menu')}>
          ☰
        </button>
        <h1>
          <button aria-haspopup="dialog" onClick={() => setOpen('month')}>
            {parts(`${ym}-01`).y}年{parts(`${ym}-01`).m}月<small aria-hidden="true">▾</small>
          </button>
        </h1>
        {(snap.pending || !snap.synced) && <span className="sync">{snap.pending ? '未同期の変更あり' : '圏外'}</span>}
        <button aria-label="今日へ" onClick={() => (tab ? pick(today) : go(today))}>
          <svg className="td" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 5 3.5 9.5 8 14 M4 9.5h10.5a5 5 0 0 1 0 10H10" />
          </svg>
        </button>
      </header>
      <Calendar data={data} ym={ym} sel={sel} today={today} marked={tab !== '' || open === 'day'} onPick={pick} onMonth={month} />
      {(tab === 'shift' || tab === 'assign') && (
        <section className="panel" key={tab}>
          <div className="pt">
            <b>{dateText(sel)}</b>
            {tab === 'shift' && (
              <button disabled={!undo.length} onClick={back}>
                1つ戻す
              </button>
            )}
            <button onClick={() => setTab('')}>閉じる</button>
          </div>
          {tab === 'shift' && <ShiftPanel data={data} onShift={shift} onSkip={skip} onImport={() => setOpen('import')} onSettings={() => setOpen('shiftPresets')} />}
          {tab === 'assign' && <AssignPanel data={data} store={store} date={sel} onSettings={() => setOpen('assignPresets')} />}
        </section>
      )}
      {!tab && open === 'day' && (
        <DayInfo
          data={data}
          date={sel}
          onMove={(n) => go(addDays(sel, n))}
          onTab={openTab}
          isDouble={() => quick() && tap.current.moved}
          onEdit={editOcc}
          onDelete={setDel}
          onClose={() => !del && setOpen('')}
        />
      )}
      <nav>
        {TABS.map(([k, l]) => (
          <button key={k} aria-pressed={tab === k} onClick={() => openTab(k)}>
            {l}
          </button>
        ))}
      </nav>
      {tab === 'event' && (
        <EventForm
          ev={edit.ev}
          color={eventColor(edit.ev, data.colorPresets)}
          error={error}
          onChange={(ev) => {
            setEdit({ ...edit, ev })
            if (ev.startDate !== sel) go(ev.startDate)
          }}
          onColor={() => setOpen('color')}
          onSave={trySave}
          onDelete={() => (edit.old!.repeat ? setOpen('askDelete') : remove('all'))}
          onClose={() => mayDrop() && setTab('')}
        />
      )}
      {open === 'month' && (
        <MonthPicker
          ym={ym}
          onPick={(to) => {
            setOpen('')
            show(to)
          }}
          onClose={() => setOpen('')}
        />
      )}
      {open === 'menu' && <MenuSheet data={data} store={store} synced={snap.synced} onWipe={() => {
            localStorage.removeItem(COLOR_KEY)
            setUndo([])
            store.wipe()
          }} onLeave={() => {
            // 別の人がログインしたときに見えないよう、控えを消す
            localStorage.removeItem(DRAFT_KEY)
            onLeave()
          }} onClose={() => setOpen('')} />}
      {(open === 'shiftPresets' || open === 'assignPresets') && (
        <PresetSheet kind={open} data={data} store={store} onClose={() => setOpen('')} />
      )}
      {open === 'color' && (
        <ColorSheet
          presets={data.colorPresets}
          value={edit.ev.colorId}
          onPick={(p) => {
            setEdit({ ...edit, ev: { ...edit.ev, colorId: p.id, color: p.color } })
            setOpen('')
          }}
          onSettings={() => setOpen('colorPresets')}
          onClose={() => setOpen('')}
        />
      )}
      {open === 'colorPresets' && <PresetSheet kind="colorPresets" data={data} store={store} onClose={() => setOpen('color')} />}
      {open === 'import' && (
        <ImportPage
          data={data}
          store={store}
          ym={ym}
          onDone={(to) => {
            // 「1つ戻す」は1日ずつの入力のためのもの。まとめて入れた後に押すと、別の日が戻って紛らわしい
            setUndo([])
            setOpen('')
            setTab('')
            go(`${to}-01`)
          }}
          onClose={() => setOpen('')}
        />
      )}
      {open === 'askSave' && (
        <ScopeSheet
          verb="変更"
          oneOk={JSON.stringify(edit.ev.repeat) === JSON.stringify(edit.first.repeat)}
          onPick={save}
          onClose={() => setOpen('')}
        />
      )}
      {open === 'askDelete' && <ScopeSheet verb="削除" oneOk onPick={remove} onClose={() => setOpen('')} />}
      {del &&
        (del.event.repeat ? (
          <ScopeSheet verb="削除" oneOk onPick={removeSwiped} onClose={() => setDel(null)} />
        ) : (
          <ConfirmDelete onDelete={() => removeSwiped('all')} onClose={() => setDel(null)} />
        ))}
    </>
  )
}
