import { useEffect, useRef, useState } from 'react'
import { version } from '../../package.json'
import { API_URL, revokeAll } from '../data/api.ts'
import { MAX_FILES, prepare, sendFile, sendText } from '../data/feedback.ts'
import { CHANGELOG } from '../logic/changelog.ts'
import { Sheet } from './parts.tsx'

export { version }
const APP_URL = 'https://shift-calendar-tap.web.app/'
const SEEN_KEY = 'shift-calendar-seen'

/** まだ見ていない更新があるか。初めて使う人には印を出さない */
export function hasNews() {
  const seen = localStorage.getItem(SEEN_KEY)
  if (!seen) localStorage.setItem(SEEN_KEY, version)
  return !!seen && seen !== version
}

export function HistorySheet({ onClose }: { onClose: () => void }) {
  useEffect(() => localStorage.setItem(SEEN_KEY, version), [])
  return (
    <Sheet title={<b>更新履歴</b>} onClose={onClose}>
      {CHANGELOG.map((r) => (
        <section className="rel" key={r.version}>
          <h3>
            {r.version}
            <small>
              {r.version === version && '今のバージョン・'}
              {new Date(`${r.date}T00:00`).toLocaleDateString('ja-JP', { dateStyle: 'long' })}
            </small>
          </h3>
          <ul>
            {r.items.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </section>
      ))}
    </Sheet>
  )
}

const HOW: [string, string][] = [
  ['日付を1回押す', 'その日の詳細を見る'],
  ['日付を2回押す', '予定を入力する'],
  ['カレンダーを横に払う', '前の月・次の月へ動く'],
  ['上の年月を押す', '見たい年と月を選ぶ'],
  ['右上の矢印', '今日へ戻る'],
  ['予定を左へずらす', '「削除」が出る'],
  ['シフト', '押すとその日に入り、次の日へ進む'],
  ['シフトの「まとめて入れる」', '月のスクショか、外部 AI（ChatGPT、Gemini、Claude など）の答えから、1か月分を一度に入れる'],
  ['割り当て', '1日に何個でも入れられる。メモも書ける'],
  ['歯車マーク', 'シフトや割り当てのボタンを作る・直す'],
  ...(API_URL ? [['メニューの「外部連携（API）」', 'AI のアシスタントなどに、カレンダーを見せたり変えてもらったりする。手順はその画面にある'] as [string, string]] : []),
]
export const HowSheet = ({ onClose }: { onClose: () => void }) => (
  <Sheet title={<b>使い方</b>} onClose={onClose}>
    <dl className="how">
      {HOW.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  </Sheet>
)

export function ShareSheet({ onClose }: { onClose: () => void }) {
  const [note, setNote] = useState('')
  const copy = () =>
    navigator.clipboard.writeText(APP_URL).then(
      () => setNote('コピーしました。'),
      () => setNote(`コピーできませんでした。リンクはこちらです: ${APP_URL}`),
    )
  return (
    <Sheet title={<b>このアプリを共有</b>} onClose={onClose}>
      <p>スマホのカメラで読み取ると、アプリが開きます。</p>
      <img className="qr" src="/qr.svg" alt="アプリを開く QR コード" />
      <p className="note">伝わるのはアプリの場所だけです。あなたの予定やシフトは共有されません。</p>
      <div className="go">
        <button onClick={() => void copy()}>リンクをコピー</button>
        {'share' in navigator && (
          // 送り先を選ばずに閉じたときも失敗として返るので、何もしない
          <button className="m" onClick={() => navigator.share({ title: 'シフトタップカレンダー', url: APP_URL }).catch(() => {})}>
            リンクを送る
          </button>
        )}
      </div>
      {note && <p role="status">{note}</p>}
    </Sheet>
  )
}

interface WipeProps {
  synced: boolean
  onBackup: () => Promise<string>
  onWipe: () => void
  onClose: () => void
}
export function WipeSheet({ synced, onBackup, onWipe, onClose }: WipeProps) {
  const [note, setNote] = useState('')
  return (
    <Sheet title={<b>全データの削除</b>} onClose={onClose}>
      <p>
        予定、シフト、割り当て、メモ、ボタンと色の設定を、<b>すべて消します</b>。{API_URL && '外部連携のトークンも使えなくなります。'}ゴミ箱にも残らず、元に戻せません。
      </p>
      <p>先にバックアップを保存しておくと、後で復元できます。</p>
      {!synced && <p className="err">圏外です。つながってから削除できます。</p>}
      <div className="go">
        <button className="m" onClick={() => void onBackup().then(setNote)}>
          バックアップを保存
        </button>
      </div>
      <div className="go">
        <button
          className="bad"
          disabled={!synced}
          onClick={() => {
            // synced は一度つながれば true のままなので、押したときにも確かめる
            if (!navigator.onLine) return setNote('圏外です。つながってから削除できます。')
            if (!confirm('本当にすべてのデータを削除しますか？ 元に戻せません。')) return
            onWipe()
            setNote('すべて削除しました。')
            if (API_URL) {
              revokeAll().catch(() =>
                setNote('データは削除しました。外部連携のトークンだけ失効できませんでした。メニューの「外部連携（API）」から失効してください。'),
              )
            }
          }}
        >
          すべて削除する
        </button>
      </div>
      {note && <p role="status">{note}</p>}
    </Sheet>
  )
}

interface Shot {
  id: number
  blob: Blob
  url: string
}
export function FeedbackPage({ onClose }: { onClose: () => void }) {
  const [message, setMessage] = useState('')
  const [contact, setContact] = useState('')
  const [website, setWebsite] = useState('')
  const [shots, setShots] = useState<Shot[]>([])
  const [error, setError] = useState('')
  /** 送信中や画像の準備中に出す文字。空なら何もしていない */
  const [busy, setBusy] = useState('')
  const [done, setDone] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const serial = useRef(0)
  /** 途中で通信が切れたとき、続きから送るための控え */
  const sent = useRef<{ ticket?: string; ids: number[] } | null>(null)
  const id = useRef(crypto.randomUUID())
  const urls = useRef<string[]>([])
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), [])

  const add = async (files: File[]) => {
    const room = MAX_FILES - shots.length
    const bad = files.length > room ? [`付けられるのは${MAX_FILES}個までです。先頭の${room}個だけ付けました。`] : []
    setError('')
    setBusy('画像を準備しています…')
    const list: Shot[] = []
    for (const f of files.slice(0, room)) {
      try {
        const blob = await prepare(f)
        const url = URL.createObjectURL(blob)
        urls.current.push(url)
        list.push({ id: serial.current++, blob, url })
      } catch (e) {
        bad.push((e as Error).message)
      }
    }
    setShots((s) => [...s, ...list])
    setError(bad.join('\n'))
    setBusy('')
  }

  const send = async () => {
    if (!message.trim()) return setError('内容を書いてください。')
    setError('')
    setBusy('送っています…')
    try {
      sent.current ??= { ticket: (await sendText({ id: id.current, version, message: message.trim(), contact: contact.trim(), website, files: shots.length })).ticket, ids: [] }
      const { ticket, ids } = sent.current
      if (shots.length && !ticket) throw new Error('no ticket')
      for (const [i, s] of shots.entries()) {
        if (ids.includes(s.id)) continue
        setBusy(`画像・動画を送っています（${i + 1}/${shots.length}）`)
        await sendFile(ticket!, i, s.blob)
        ids.push(s.id)
      }
      setDone(true)
    } catch (e) {
      // 受け口は、続きを送るための控えを6時間で捨てる
      const late = (e as Error).message === 'bad ticket'
      if (late) {
        sent.current = null
        id.current = crypto.randomUUID()
      }
      setError(
        late
          ? '時間がたったので、続きから送れません。もう一度「送信」を押すと、最初から送り直します。'
          : !sent.current
          ? '送れませんでした。電波の良い所で、もう一度「送信」を押してください。'
          : sent.current.ticket
            ? '文章は届きましたが、画像・動画の一部が送れていません。もう一度「送信」を押すと、残りを送ります。'
            : '文章は届きましたが、今は画像・動画を受け取れません。',
      )
    }
    setBusy('')
  }
  const locked = !!busy || !!sent.current
  const close = () => {
    if (done || (!message.trim() && !shots.length && !busy) || confirm('フィードバックを閉じますか？ まだ送っていない内容は消えます。')) onClose()
  }

  return (
    <form
      className="panel page"
      aria-label="フィードバックを送る"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      <div className="top">
        <button type="button" aria-label="閉じる" onClick={close}>
          ✕
        </button>
        {!done && (
          <button className="m" disabled={!!busy}>
            送信
          </button>
        )}
      </div>
      <div className="fb">
        <h2>フィードバックを送る</h2>
        {done ? (
          <p role="status">送りました。ありがとうございます。</p>
        ) : (
          <>
            {busy && <p role="status">{busy}</p>}
            {error && (
              <p className="err pre" role="alert">
                {error}
              </p>
            )}
            <textarea
              className="memo"
              rows={7}
              maxLength={2000}
              disabled={locked}
              aria-label="内容"
              placeholder="困ったことや、ほしい機能を書いてください"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <h3>
              画像・動画<small>{`${shots.length}/${MAX_FILES}`}</small>
            </h3>
            <div className="shots">
              {shots.map((s, i) => (
                <div key={s.id}>
                  {s.blob.type.startsWith('video/') ? <video src={`${s.url}#t=0.1`} muted playsInline preload="metadata" /> : <img src={s.url} alt={`付けた画像${i + 1}`} />}
                  {!locked && (
                    <button type="button" aria-label={`${i + 1}個目を外す`} onClick={() => setShots(shots.filter((x) => x !== s))}>
                      <span>✕</span>
                    </button>
                  )}
                </div>
              ))}
              {shots.length < MAX_FILES && !locked && (
                <button type="button" className="add" onClick={() => pick.current!.click()}>
                  ＋<small>追加</small>
                </button>
              )}
            </div>
            <input
              ref={pick}
              type="file"
              accept="image/*,video/*"
              multiple
              hidden
              onChange={(e) => {
                const files = [...(e.target.files ?? [])]
                e.target.value = ''
                if (files.length) void add(files)
              }}
            />
            <label>
              <h3>
                連絡先<small>書かなくてもかまいません</small>
              </h3>
              <input className="memo" maxLength={200} disabled={locked} placeholder="返事がほしいとき" value={contact} onChange={(e) => setContact(e.target.value)} />
            </label>
            {/* いたずらの自動送信だけが埋める、見えない欄 */}
            <input className="trap" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} />
            <p className="note">送られるのは、ここに書いた文章、付けた画像・動画、アプリのバージョンだけです。患者さんの名前などが写っていないか、確かめてから送ってください。</p>
          </>
        )}
      </div>
    </form>
  )
}
