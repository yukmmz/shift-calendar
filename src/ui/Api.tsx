import { useEffect, useState } from 'react'
import { API_URL, createToken, listTokens, revokeToken } from '../data/api.ts'
import type { ApiToken } from '../data/api.ts'
import { Sheet } from './parts.tsx'

/** api/src/auth.ts の MAX_TOKENS と同じ */
const MAX = 5
const day = (ms: number) => new Date(ms).toLocaleDateString('ja-JP')
const when = (ms: number) => new Date(ms).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })

/** AI に渡す説明。トークンは入れない */
const GUIDE = `私のカレンダーを、次の API で見たり変えたりしてください。
・API の場所: ${API_URL}/api/v1
・使い方の定義（OpenAPI）: ${API_URL}/api/v1/openapi.json
・認証: Authorization: Bearer のヘッダーにトークンを入れる。トークンは API キーの欄に別に登録するので、会話には書かない
・User-Agent には、内容の分かる名前を付ける
・シフトの種類、割り当て、予定の色の ID は、推測せず、先に一覧を取得する
・追加・変更・削除の前に、内容を見せて私の確認を取る。予定の削除は、どの予定かも確かめる
・繰り返しの予定は「この日だけ・この日以降・すべて」のどれかを私に聞く`

const RANGE = [
  [false, 'シフトだけ（シフトの日のメモも）'],
  [true, '全部（割り当てと予定も）'],
] as const
const POWER = [
  [false, '見るだけ'],
  [true, '追加・変更・削除もできる'],
] as const
const scopeText = (s: string[]) =>
  `${s.includes('calendar:read') ? '全部' : 'シフトとメモ'}・${s.includes('shifts:write') ? '変更もできる' : '見るだけ'}`

export function ApiSheet({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<ApiToken[]>()
  const [name, setName] = useState('')
  const [all, setAll] = useState(false)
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

  const guide = (
    <div className="go">
      <button onClick={() => void copy(GUIDE, () => setNote('AI に渡す説明をコピーしました。'))}>AI に渡す説明をコピー</button>
    </div>
  )

  if (fresh) {
    return (
      <Sheet title={<b>トークンを発行しました</b>} onClose={close}>
        <p>
          <b>表示できるのは今だけです。</b>コピーして、使う AI の API キーの入力欄に貼り付けてください。
        </p>
        <code className="token">{fresh}</code>
        <p className="note">このトークンを持つ人は、あなたのカレンダーを{write ? '見たり、変えたりできます' : '見られます'}。LINE やメールで送らないでください。</p>
        <div className="go">
          <button className="m" onClick={() => void copy(fresh, () => { setCopied(true); setNote('コピーしました。') })}>
            トークンをコピー
          </button>
        </div>
        <p>次に、この説明を AI に送ってください（トークンは入っていません）。</p>
        {guide}
        {note && <p role="status">{note}</p>}
      </Sheet>
    )
  }
  return (
    <Sheet title={<b>外部連携（API）</b>} onClose={close}>
      <p className="note">
        AI のアシスタントなどから、あなたのカレンダーを見たり、変えたりできるようにします。使わない人は、何もしなくて大丈夫です。
      </p>
      {list?.map((t) => (
        <div className="row" key={t.id}>
          <span>
            {t.name}
            <small>{scopeText(t.scopes)}・末尾 {t.last4}</small>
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
            void run(async () => setFresh((await createToken(name.trim(), all, write)).token))
          }}
        >
          <b>新しいトークン</b>
          <input className="memo" aria-label="トークンの名前" placeholder="名前（例: Muse用）" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          <fieldset>
            <legend>見せるもの</legend>
            {RANGE.map(([v, label]) => (
              <label key={label}>
                <input type="radio" name="range" checked={all === v} onChange={() => setAll(v)} />
                {label}
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>できること</legend>
            {POWER.map(([v, label]) => (
              <label key={label}>
                <input type="radio" name="power" checked={write === v} onChange={() => setWrite(v)} />
                {label}
              </label>
            ))}
          </fieldset>
          {write && (
            <p className="note">
              AI が間違えて変えても、「元に戻す」は使えません。先に「バックアップと復元」で保存しておくと安心です。丸ごと消した予定は、ゴミ箱に30日残ります。
            </p>
          )}
          <div className="go">
            <button className="m" disabled={busy || !name.trim()}>
              発行する
            </button>
          </div>
        </form>
      )}
      <section className="steps">
        <b>使い方</b>
        <ol>
          <li>上の「新しいトークン」で、見せるものとできることを選んで発行する</li>
          <li>トークンをコピーして、使う AI の API キーの入力欄に貼る</li>
          <li>下のボタンで説明をコピーして、AI に送る</li>
          <li>「来週の予定とシフトを教えて」のように頼む</li>
        </ol>
        <p className="note">ボタンと色の設定は、AI からは変えられません。やめるときは「失効」を押すと、すぐに使えなくなります。</p>
      </section>
      {guide}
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
