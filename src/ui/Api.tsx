import { useEffect, useState } from 'react'
import { API_URL, createToken, listTokens, revokeToken } from '../data/api.ts'
import type { ApiToken } from '../data/api.ts'
import { Sheet } from './parts.tsx'

/** api/src/auth.ts の MAX_TOKENS と同じ */
const MAX = 5
const day = (ms: number) => new Date(ms).toLocaleDateString('ja-JP')
const when = (ms: number) => new Date(ms).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })

export function ApiSheet({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<ApiToken[]>()
  const [name, setName] = useState('')
  const [write, setWrite] = useState(false)
  const [fresh, setFresh] = useState('')
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(true)
  const [note, setNote] = useState('')

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setNote('')
    try {
      await fn()
    } catch {
      setNote('うまくいきませんでした。電波の良い所で、もう一度試してください。')
    }
    setBusy(false)
  }
  const load = () => run(async () => setList(await listTokens()))
  useEffect(() => void load(), [])

  const close = () => {
    if (fresh && !copied && !confirm('トークンをまだコピーしていません。閉じると、もう表示できません。閉じますか？')) return
    onClose()
  }
  const copy = (text: string, done: () => void) =>
    navigator.clipboard.writeText(text).then(done, () => setNote('コピーできませんでした。文字を長押しして選んでください。'))

  if (fresh) {
    return (
      <Sheet title={<b>トークンを発行しました</b>} onClose={close}>
        <p>
          <b>表示できるのは今だけです。</b>コピーして、連携するアプリの入力欄に貼り付けてください。
        </p>
        <code className="token">{fresh}</code>
        <p className="note">このトークンを持つ人は、あなたのシフトとメモを見られます。LINE やメールで送らないでください。</p>
        <div className="go">
          <button className="m" onClick={() => void copy(fresh, () => { setCopied(true); setNote('コピーしました。') })}>
            トークンをコピー
          </button>
        </div>
        {note && <p role="status">{note}</p>}
      </Sheet>
    )
  }
  return (
    <Sheet title={<b>外部連携（API）</b>} onClose={close}>
      <p className="note">
        AI のアシスタントなどから、あなたのシフトとその日のメモを読み書きできるようにします。使わない人は、何もしなくて大丈夫です。
      </p>
      {list?.map((t) => (
        <div className="row" key={t.id}>
          <span>
            {t.name}
            <small>{t.scopes.includes('shifts:write') ? '読み取りと変更' : '読み取りだけ'}・末尾 {t.last4}</small>
            <small>
              {day(t.createdAt)} に発行・{t.lastUsedAt ? `最後に使ったのは ${when(t.lastUsedAt)}` : 'まだ使われていません'}
            </small>
          </span>
          <button
            className="link"
            disabled={busy}
            onClick={() => {
              if (confirm(`「${t.name}」を失効しますか？ このトークンはすぐに使えなくなり、元に戻せません。`)) void run(async () => setList(await revokeToken(t.id)))
            }}
          >
            失効
          </button>
        </div>
      ))}
      {!list && (busy ? <p className="note">読み込み中…</p> : (
        <div className="go">
          <button onClick={() => void load()}>もう一度読み込む</button>
        </div>
      ))}
      {list && list.length >= MAX && <p className="note">トークンは{MAX}個までです。新しく作るには、使っていないものを失効してください。</p>}
      {list && list.length < MAX && (
        <form
          className="issue"
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => setFresh((await createToken(name.trim(), write)).token))
          }}
        >
          <b>新しいトークン</b>
          <input className="memo" aria-label="トークンの名前" placeholder="名前（例: Muse用）" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          <label>
            <input type="radio" name="scope" checked={!write} onChange={() => setWrite(false)} />
            シフトの読み取りだけ
          </label>
          <label>
            <input type="radio" name="scope" checked={write} onChange={() => setWrite(true)} />
            シフトの読み取りと変更
          </label>
          <div className="go">
            <button className="m" disabled={busy || !name.trim()}>
              発行する
            </button>
          </div>
        </form>
      )}
      {note && <p role="status">{note}</p>}
      <p className="note">
        API の場所:{' '}
        <button className="url" onClick={() => void copy(`${API_URL}/api/v1`, () => setNote('API の場所をコピーしました。'))}>
          {API_URL}/api/v1
        </button>
      </p>
    </Sheet>
  )
}
