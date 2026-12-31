import { useEffect, useState } from 'react'
import type { Snapshot, Store } from '../data/core.ts'
import { addDays, diffDays, parts, today as readToday } from '../logic/date.ts'
import { dateText, moveStart, newEvent, problem } from '../logic/event.ts'
import { editEvent, removeEvent } from '../logic/repeat.ts'
import type { Occurrence, Scope } from '../logic/repeat.ts'
import { enterShift } from '../logic/shift.ts'
import type { CalEvent, DateStr } from '../logic/types.ts'
import { Calendar } from './Calendar.tsx'
import type { Mode } from './Calendar.tsx'
import { EventForm } from './EventForm.tsx'
import { AssignPanel, ShiftPanel } from './Panels.tsx'
import { DaySheet, MenuSheet, PresetSheet, ScopeSheet } from './Sheets.tsx'

type Tab = 'shift' | 'assign' | 'event'
type Open = '' | 'day' | 'menu' | 'shiftPresets' | 'assignPresets' | 'askSave' | 'askDelete'
const TABS: [Tab, string][] = [
  ['shift', 'シフト'],
  ['assign', '割り当て'],
  ['event', '予定'],
]
const MODES: [Mode, string][] = [
  ['all', '月全体'],
  ['near', '前後1週間'],
  ['week', 'その週だけ'],
]
const MODE_KEY = 'shift-calendar-modes'
// TODO: [ASSUMPTION] 見せ方はまだ決まっていないので、見本と同じ初期値にして、画面で切り替えられるようにしておく
const FIRST_MODES: Record<Tab, Mode> = { shift: 'all', assign: 'all', event: 'week' }
const readModes = (): Record<Tab, Mode> => {
  try {
    return { ...FIRST_MODES, ...JSON.parse(localStorage.getItem(MODE_KEY) ?? '{}') }
  } catch {
    return FIRST_MODES
  }
}

/** 編集中の予定。old と occ は、すでにある予定を開いたときの元の内容とその回の開始日 */
interface Editing {
  ev: CalEvent
  first: CalEvent
  old: CalEvent | null
  occ: DateStr
}
const blank = (date: DateStr): Editing => {
  const ev = newEvent(date)
  return { ev, first: ev, old: null, occ: '' }
}

/** 書きかけか。日付はカレンダーを押すだけで変わるので、新しい予定では長さだけを見る */
const dirty = ({ ev, first, old }: Editing) => {
  const key = (e: CalEvent) =>
    JSON.stringify(old ? e : { ...e, startDate: '', endDate: diffDays(e.startDate, e.endDate) })
  return key(ev) !== key(first)
}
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
  const [modes, setModes] = useState(readModes)
  const [undo, setUndo] = useState<{ date: DateStr; shiftIds: string[] }[]>([])
  const [edit, setEdit] = useState<Editing>(() => draft ?? blank(today))
  const [error, setError] = useState('')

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
    if (t === 'event') setEdit(blank(from))
    setTab(t)
  }
  const pick = (d: DateStr) => {
    go(d)
    if (!tab) setOpen('day')
    if (tab === 'event') setEdit({ ...edit, ev: moveStart(edit.ev, d, edit.ev.startTime) })
  }
  const month = (n: number) => {
    const { y, m } = parts(`${ym}-01`)
    const first = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10)
    if (tab) pick(first)
    else setYm(first.slice(0, 7))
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
    done(ev.startDate)
  }
  const remove = (scope: Scope) => {
    store.apply(removeEvent(edit.old!, edit.occ, scope))
    done(edit.occ)
  }
  const trySave = () => {
    const p = problem(edit.ev)
    setError(p)
    if (p) return
    if (edit.old?.repeat) setOpen('askSave')
    else save('all')
  }

  const setMode = (m: Mode) => {
    if (!tab) return
    const next = { ...modes, [tab]: m }
    setModes(next)
    localStorage.setItem(MODE_KEY, JSON.stringify(next))
  }
  const mode = tab ? modes[tab] : 'all'
  const heading = tab !== 'event' ? dateText(sel) : edit.old ? '予定を編集' : '予定を追加'

  return (
    <>
      <header>
        <button aria-label="メニュー" onClick={() => setOpen('menu')}>
          ☰
        </button>
        <h1>
          {parts(`${ym}-01`).y}年{parts(`${ym}-01`).m}月
        </h1>
        {(snap.pending || !snap.synced) && <span className="sync">{snap.pending ? '未同期の変更あり' : '圏外'}</span>}
        <button aria-label="今日へ" onClick={() => (tab ? pick(today) : go(today))}>
          <span className="td">{parts(today).d}</span>
        </button>
        <button className="ar" aria-label="前の月" onClick={() => month(-1)}>
          ‹
        </button>
        <button className="ar" aria-label="次の月" onClick={() => month(1)}>
          ›
        </button>
      </header>
      <Calendar data={data} ym={ym} sel={sel} today={today} mode={mode} marked={tab !== '' || open === 'day'} onPick={pick} onMonth={month} />
      {tab && (
        <section className={mode === 'all' ? 'panel' : 'panel grow'} key={tab}>
          <div className="pt">
            <b>{heading}</b>
            {tab === 'shift' && (
              <button disabled={!undo.length} onClick={back}>
                1つ戻す
              </button>
            )}
            <button onClick={() => mayDrop() && setTab('')}>閉じる</button>
          </div>
          <div className="seg" role="group" aria-label="入力中のカレンダー表示">
            {MODES.map(([k, l]) => (
              <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}>
                {l}
              </button>
            ))}
          </div>
          {tab === 'shift' && <ShiftPanel data={data} onShift={shift} onSkip={skip} onSettings={() => setOpen('shiftPresets')} />}
          {tab === 'assign' && <AssignPanel data={data} store={store} date={sel} onSettings={() => setOpen('assignPresets')} />}
          {tab === 'event' && (
            <EventForm
              ev={edit.ev}
              error={error}
              onChange={(ev) => {
                setEdit({ ...edit, ev })
                if (ev.startDate !== sel) go(ev.startDate)
              }}
              onSave={trySave}
              onDelete={() => (edit.old!.repeat ? setOpen('askDelete') : remove('all'))}
            />
          )}
        </section>
      )}
      <nav>
        {TABS.map(([k, l]) => (
          <button key={k} aria-pressed={tab === k} onClick={() => openTab(k)}>
            {l}
          </button>
        ))}
      </nav>
      {open === 'day' && (
        <DaySheet data={data} date={sel} onMove={(n) => go(addDays(sel, n))} onTab={openTab} onEdit={editOcc} onClose={() => setOpen('')} />
      )}
      {open === 'menu' && <MenuSheet data={data} store={store} onLeave={() => {
            // 別の人がログインしたときに見えないよう、控えを消す
            localStorage.removeItem(DRAFT_KEY)
            onLeave()
          }} onClose={() => setOpen('')} />}
      {(open === 'shiftPresets' || open === 'assignPresets') && (
        <PresetSheet kind={open} data={data} store={store} onClose={() => setOpen('')} />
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
    </>
  )
}
