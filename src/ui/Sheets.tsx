import { useRef, useState } from 'react'
import { API_URL } from '../data/api.ts'
import type { Kind, Store } from '../data/core.ts'
import { exportText, parseBackup } from '../logic/backup.ts'
import type { Backup } from '../logic/backup.ts'
import { colorList, eventColor, holidayColor, holidayPreset, nextColor } from '../logic/color.ts'
import { today } from '../logic/date.ts'
import { dateText, NO_TITLE, repeatText, spanText } from '../logic/event.ts'
import { holiday } from '../logic/holiday.ts'
import { occurrences } from '../logic/repeat.ts'
import type { Occurrence, Scope } from '../logic/repeat.ts'
import { move } from '../logic/shift.ts'
import { alive, KEEP_DAYS, trashed } from '../logic/trash.ts'
import type { AllData, AssignPreset, Base, ColorPreset, DateStr, ShiftPreset } from '../logic/types.ts'
import { FeedbackPage, hasNews, HistorySheet, HowSheet, ShareSheet, version, WipeSheet } from './About.tsx'
import { ApiSheet } from './Api.tsx'
import { InstallGuide, isIos } from './InstallGuide.tsx'
import { paint, Sheet, useDraft, useEscape } from './parts.tsx'

interface DayProps {
  data: AllData
  date: DateStr
  onMove: (n: number) => void
  onTab: (t: 'shift' | 'assign' | 'event') => void
  /** ダブルタップの2回目か。詳細が開くと日付の位置が動き、2回目がこの上に落ちることがある */
  isDouble: () => boolean
  onEdit: (o: Occurrence) => void
  onDelete: (o: Occurrence) => void
  onClose: () => void
}
/** その日の詳細。カレンダーの下に出し、開いたまま別の日を押せるようにする */
export function DayInfo({ data, date, onMove, onTab, isDouble, onEdit, onDelete, onClose }: DayProps) {
  const rec = data.days.find((d) => d.id === date)
  const shift = data.shiftPresets.find((p) => p.id === rec?.shiftIds[0])
  const time = shift?.start && shift.end ? `${shift.start}〜${shift.end < shift.start ? '翌' : ''}${shift.end}` : ''
  const assigns = rec?.assigns ?? []
  useEscape(onClose)
  return (
    <section
      className="info"
      aria-label="日付の詳細"
      onClickCapture={(e) => {
        if (!isDouble()) return
        e.stopPropagation()
        onTab('event')
      }}
    >
      <div className="pt">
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
        <button onClick={onClose}>閉じる</button>
      </div>
      <div className="body" key={date} onPointerDown={(e) => closeSwipes(e.currentTarget, e.target as Node)}>
        <div className="sum">
          <div className="tags">
            <button aria-label={`シフト ${shift ? `${shift.name} ${time}` : 'なし'}`} onClick={() => onTab('shift')}>
              {shift ? <i style={paint(shift.color)}>{shift.name}</i> : <i className="none">＋シフト</i>}
              {time}
            </button>
            {(assigns.length > 0 || !rec?.memo) && (
              <button aria-label={`割り当て ${assigns.map((a) => a.name).join('、') || 'なし'}`} onClick={() => onTab('assign')}>
                {assigns.map((a, i) => (
                  <i key={i} style={paint(a.color)}>
                    {a.name}
                  </i>
                ))}
                {!assigns.length && <i className="none">＋割り当て・メモ</i>}
              </button>
            )}
          </div>
          {rec?.memo && (
            <button className="pre" aria-label={`メモ ${rec.memo}`} onClick={() => onTab('assign')}>
              {rec.memo}
            </button>
          )}
        </div>
        <hr />
        {occurrences(data.events, date, date).map((o) => (
          <div className="swipe" key={`${o.event.id}/${o.start}`}>
            <button className="row" onClick={() => onEdit(o)}>
              <i style={{ background: eventColor(o.event, data.colorPresets).color }} />
              <span>
                {o.event.title || NO_TITLE}
                <small>
                  {[eventColor(o.event, data.colorPresets).name, spanText(o.start, o.end), o.event.repeat && repeatText(o.event.repeat, o.event.startDate)]
                    .filter(Boolean)
                    .join('・')}
                </small>
                {o.event.memo && <small className="pre">{o.event.memo}</small>}
              </span>
            </button>
            <button
              className="del"
              aria-label={`${o.event.title || NO_TITLE}を削除`}
              onClick={(e) => {
                closeSwipes(e.currentTarget.closest('.body')!)
                onDelete(o)
              }}
            >
              削除
            </button>
          </div>
        ))}
        <div className="go">
          <button className="m" onClick={() => onTab('event')}>
            予定を追加
          </button>
        </div>
      </div>
    </section>
  )
}

/** 横にずらして出した「削除」をしまう。except を含む行はそのままにする */
const closeSwipes = (body: Element, except?: Node) =>
  body.querySelectorAll('.swipe').forEach((s) => !(except && s.contains(except)) && s.scrollTo({ left: 0, behavior: 'smooth' }))

export function ConfirmDelete({ onDelete, onClose }: { onDelete: () => void; onClose: () => void }) {
  useEscape(onClose)
  return (
    <div className="veil center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dlg" role="alertdialog" aria-modal="true" aria-label="予定の削除">
        <p>この予定を削除してもよろしいですか？</p>
        <div className="go">
          <button onClick={onClose}>キャンセル</button>
          <button className="bad" onClick={onDelete}>
            予定を削除
          </button>
        </div>
      </div>
    </div>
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

interface ColorProps {
  presets: ColorPreset[]
  value: string | undefined
  onPick: (p: ColorPreset) => void
  onSettings: () => void
  onClose: () => void
}
export const ColorSheet = ({ presets, value, onPick, onSettings, onClose }: ColorProps) => (
  <Sheet title={<b>色</b>} onClose={onClose}>
    {colorList(presets).map((p, i) => (
      <button className="row" key={p.id} aria-label={p.name || `名前のない色${i + 1}`} aria-pressed={p.id === value} onClick={() => onPick(p)}>
        <b className="sw" style={{ background: p.color }} />
        <span>{p.name}</span>
        {p.id === value && <span className="ck">✓</span>}
      </button>
    ))}
    <div className="go">
      <button onClick={onSettings}>色を編集</button>
    </div>
  </Sheet>
)

type PresetKind = 'shiftPresets' | 'assignPresets' | 'colorPresets'
const PRESET_TITLE: Record<PresetKind, string> = {
  shiftPresets: 'シフトのボタン',
  assignPresets: '割り当てのボタン',
  colorPresets: '予定の色',
}
type Preset = AssignPreset & Partial<Pick<ShiftPreset, 'start' | 'end'>>
export function PresetSheet({ kind, data, store, onClose }: { kind: PresetKind; data: AllData; store: Store; onClose: () => void }) {
  const isShift = kind === 'shiftPresets'
  const isColor = kind === 'colorPresets'
  const list: Preset[] = isColor ? colorList(data.colorPresets) : alive<Preset>(data[kind]).sort((a, b) => a.order - b.order)
  const add = () => {
    const base = {
      id: crypto.randomUUID(),
      name: '',
      color: isColor ? nextColor(data.colorPresets) : '#5b7fa6',
      hidden: false,
      order: Math.max(-1, ...list.map((p) => p.order)) + 1,
      updatedAt: 0,
      deletedAt: null,
    }
    if (isShift) store.save('shiftPresets', { ...base, start: '', end: '' })
    else store.save(kind, base)
  }
  return (
    <Sheet title={<b>{isColor ? '予定と祝日の色' : PRESET_TITLE[kind]}</b>} onClose={onClose}>
      {isColor && <HolidayRow color={holidayColor(data.colorPresets)} onColor={(c) => store.save('colorPresets', holidayPreset(c))} />}
      {isColor && <p className="note">左の四角を押すと色を変えられます。名前は「仕事」など自由で、空欄でもかまいません。</p>}
      {list.map((p, i) => (
        <PresetRow
          key={p.id}
          p={p}
          isColor={isColor}
          first={i === 0}
          last={i === list.length - 1}
          onPatch={(part) => store.patch(kind, p.id, part)}
          onMove={(n) => store.save(kind, ...(move(list, i, i + n) as ShiftPreset[]))}
          onTrash={() => store.trash(kind, p)}
        />
      ))}
      <div className="go">
        <button className="m" onClick={add}>
          {isColor ? '色' : 'ボタン'}を追加
        </button>
      </div>
    </Sheet>
  )
}

function HolidayRow({ color, onColor }: { color: string; onColor: (c: string) => void }) {
  const draft = useDraft(color, onColor)
  return (
    <label className="pr one">
      <input type="color" aria-label="祝日の色" {...draft} />
      <span>祝日の色</span>
    </label>
  )
}

interface RowProps {
  p: Preset
  isColor: boolean
  first: boolean
  last: boolean
  onPatch: (part: Partial<ShiftPreset>) => void
  onMove: (n: number) => void
  onTrash: () => void
}
function PresetRow({ p, isColor, first, last, onPatch, onMove, onTrash }: RowProps) {
  const color = useDraft(p.color, (v) => onPatch({ color: v }))
  const name = useDraft(p.name, (v) => onPatch({ name: v.trim() || (isColor ? '' : p.name) }))
  const start = useDraft(p.start ?? '', (v) => onPatch({ start: v }))
  const end = useDraft(p.end ?? '', (v) => onPatch({ end: v }))
  return (
    <div className={p.hidden ? 'pr hid' : 'pr'}>
      <div>
        <input type="color" aria-label="色" {...color} />
        <input aria-label="名前" placeholder={isColor ? '名前なし' : '名前を入力'} {...name} />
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
        {!isColor && <button onClick={() => onPatch({ hidden: !p.hidden })}>{p.hidden ? '表示' : '隠す'}</button>}
        <button onClick={onTrash}>削除</button>
      </div>
    </div>
  )
}

type Page = 'colors' | 'trash' | 'backup' | 'how' | 'install' | 'share' | 'feedback' | 'history' | 'wipe' | 'api'
const MENU: [Page, string][][] = [
  [
    ['colors', '予定と祝日の色'],
    ['trash', 'ゴミ箱'],
    ['backup', 'バックアップと復元'],
    ...(API_URL ? [['api', '外部連携（API）'] as [Page, string]] : []),
  ],
  [
    ['how', '使い方'],
    ['install', 'ホーム画面に追加する方法'],
  ],
  [
    ['share', 'このアプリを共有'],
    ['feedback', 'フィードバックを送る'],
    ['history', 'バージョンと更新履歴'],
  ],
  [['wipe', '全データの削除']],
]
interface MenuProps {
  data: AllData
  store: Store
  synced: boolean
  onWipe: () => void
  onLeave: () => void
  onClose: () => void
}
export function MenuSheet({ data, store, synced, onWipe, onLeave, onClose }: MenuProps) {
  const [page, setPage] = useState<Page | ''>('')
  if (page === 'install') {
    return (
      <Sheet title={<b>ホーム画面に追加</b>} onClose={onClose}>
        <InstallGuide />
      </Sheet>
    )
  }
  if (page === 'backup') return <BackupSheet data={data} store={store} synced={synced} onClose={onClose} />
  if (page === 'colors') return <PresetSheet kind="colorPresets" data={data} store={store} onClose={onClose} />
  if (page === 'trash') {
    const kinds: [Kind, string][] = [
      ['events', '予定'],
      ['shiftPresets', PRESET_TITLE.shiftPresets],
      ['assignPresets', PRESET_TITLE.assignPresets],
      ['colorPresets', PRESET_TITLE.colorPresets],
    ]
    const items = kinds
      .flatMap(([kind, label]) => trashed<Base>(data[kind]).map((item) => ({ kind, label, item: item as Base & { title?: string; name?: string; color: string; colorId?: string; startDate?: string } })))
      .sort((a, b) => b.item.deletedAt! - a.item.deletedAt!)
    return (
      <Sheet title={<b>ゴミ箱</b>} onClose={onClose}>
        <p className="note">消したものは{KEEP_DAYS}日間ここに残ります。</p>
        {items.map(({ kind, label, item }) => (
          <div className="row" key={`${kind}/${item.id}`}>
            <i style={{ background: eventColor(item, data.colorPresets).color }} />
            <span>
              {(kind === 'events' ? item.title || NO_TITLE : item.name || '（名前なし）')}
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
  if (page === 'api') return <ApiSheet onClose={onClose} />
  if (page === 'feedback') return <FeedbackPage onClose={onClose} />
  if (page === 'history') return <HistorySheet onClose={onClose} />
  if (page === 'how') return <HowSheet onClose={onClose} />
  if (page === 'share') return <ShareSheet onClose={onClose} />
  if (page === 'wipe') return <WipeSheet synced={synced} onBackup={() => saveBackup(data)} onWipe={onWipe} onClose={onClose} />
  return (
    <Sheet title={<b>メニュー</b>} onClose={onClose}>
      {MENU.map((g) => (
        <div className="grp" key={g[0][0]}>
          {g.map(([k, label]) => (
            <button key={k} className={k === 'wipe' ? 'hol' : ''} onClick={() => setPage(k)}>
              <span>{label}</span>
              {k === 'history' && (
                <small>
                  {hasNews() && <i role="img" aria-label="新しい更新があります" />}
                  {version}
                </small>
              )}
              <span aria-hidden="true">›</span>
            </button>
          ))}
          {g[0][0] === 'wipe' && (
            <button onClick={onLeave}>
              <span>ログアウト</span>
            </button>
          )}
        </div>
      ))}
    </Sheet>
  )
}

/** ファイルを端末に保存する。iPhone のホーム画面から開いたときはダウンロードが使いにくいので、共有の画面を出す */
async function saveFile(text: string, name: string): Promise<string> {
  const file = new File([text], name, { type: 'application/json' })
  if (isIos() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return '保存先を選んでいれば、保存できています。'
    } catch (e) {
      if ((e as Error).name === 'AbortError') return '保存をやめました。'
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return '「ダウンロード」に保存しました。'
}

const saveBackup = (data: AllData) => saveFile(exportText(data), `calendar-backup-${today()}.json`)

function BackupSheet({ data, store, synced, onClose }: { data: AllData; store: Store; synced: boolean; onClose: () => void }) {
  const [note, setNote] = useState('')
  const [found, setFound] = useState<Backup | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const save = async () => setNote(await saveBackup(data))
  const load = async (f: File) => {
    setNote('')
    setFound(null)
    try {
      setFound(parseBackup(await f.text()))
    } catch (e) {
      setNote((e as Error).message)
    }
  }
  const run = (how: 'replace' | 'merge') => {
    store[how](found!)
    setFound(null)
    setNote('復元しました。')
  }
  return (
    <Sheet title={<b>バックアップと復元</b>} onClose={onClose}>
      <p className="note">予定、シフト、割り当て、メモ、ボタンと色の設定を、1つのファイルにまとめて保存します。</p>
      {!synced && <p className="err">圏外です。バックアップに最新の内容が入らないことがあります。復元は、つながってから行えます。</p>}
      <div className="go">
        <button className="m" onClick={() => void save()}>
          バックアップを保存
        </button>
      </div>
      <div className="go">
        <button disabled={!synced} onClick={() => file.current!.click()}>
          ファイルから復元
        </button>
      </div>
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
      {found && (
        <>
          <hr />
          <p>
            {found.at !== null && `${new Date(found.at).toLocaleString('ja-JP', { dateStyle: 'long', timeStyle: 'short' })} のバックアップ。`}
            予定{alive(found.data.events).length}件、シフトなどの記録{found.data.days.length}日分。
          </p>
          {found.broken.length > 0 && <p className="err">壊れていて読めない記録が{found.broken.length}件あります。それ以外を復元します。</p>}
          <div className="go">
            <button className="m" disabled={!synced} onClick={() => run('replace')}>
              この時の状態に戻す
            </button>
          </div>
          <p className="note">バックアップより後に入れたものは消えます。残したいときは、先に今のバックアップを保存してください。</p>
          <div className="go">
            <button disabled={!synced} onClick={() => run('merge')}>
              今のデータに足す
            </button>
          </div>
          <p className="note">後に入れたものは残ります。同じ日のシフトや同じ予定は、バックアップの内容に変わります。</p>
        </>
      )}
      {note && (
        <p className="note" role="status">
          {note}
        </p>
      )}
    </Sheet>
  )
}
