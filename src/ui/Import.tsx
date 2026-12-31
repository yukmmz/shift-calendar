import { useMemo, useRef, useState } from 'react'
import type { Store } from '../data/core.ts'
import { monthGrid, parts, weekday } from '../logic/date.ts'
import { dateText, WEEK } from '../logic/event.ts'
import { holiday } from '../logic/holiday.ts'
import { changed, parseAnswer, placeIn, promptText } from '../logic/importShift.ts'
import type { Read, Source } from '../logic/importShift.ts'
import { alive } from '../logic/trash.ts'
import type { AllData, DateStr } from '../logic/types.ts'
import { MonthPicker } from './MonthPicker.tsx'
import { paint, Sheet, useEscape } from './parts.tsx'
import { readShot } from './readShot.ts'

interface Props {
  data: AllData
  store: Store
  ym: string
  onDone: (ym: string) => void
  onClose: () => void
}

/** 1か月分のシフトをまとめて入れる。確認画面で「保存」を押すまで、カレンダーは何も変えない */
export function ImportPage({ data, store, ym: shownYm, onDone, onClose }: Props) {
  const presets = useMemo(() => alive(data.shiftPresets).filter((p) => p.name.trim()).sort((a, b) => a.order - b.order), [data.shiftPresets])
  const [src, setSrc] = useState<Source | null>(null)
  const [ym, setYm] = useState(shownYm)
  /** 確認画面で選び直した日。null は「入れない」 */
  const [edits, setEdits] = useState<Map<DateStr, Read | null>>(new Map())
  const [open, setOpen] = useState<DateStr | 'month' | ''>('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const shot = useRef<HTMLInputElement>(null)
  const json = useRef<HTMLInputElement>(null)

  const close = () => {
    if (!src || confirm('まとめて入れるのをやめますか？ まだ保存していません。')) onClose()
  }
  useEscape(() => !open && close())

  const review = (s: Source) => {
    setSrc(s)
    setYm(s.ym ?? shownYm)
    setEdits(new Map())
    setError('')
  }
  const fromShot = async (file: File) => {
    setError('')
    setBusy('スクショを読み取っています…')
    // 重い計算の前に、上の文字を画面に出させる
    await new Promise((r) => setTimeout(r, 50))
    try {
      const s = await readShot(file, presets)
      if (s.cells?.some((c) => c.read.id)) review(s)
      else setError('シフトを読み取れませんでした。月のカレンダー全体が写ったスクショか確かめてください。だめなときは、下の外部 AI を使う方法を試してください。')
    } catch {
      setError('この画像は開けませんでした。')
    }
    setBusy('')
  }
  const fromText = (t: string) => {
    try {
      review(parseAnswer(t, presets))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const prompt = promptText(presets.map((p) => p.name))
  const copy = () =>
    navigator.clipboard.writeText(prompt).then(
      () => setNote('コピーしました。AI にスクショと一緒に送ってください。'),
      () => setNote('コピーできませんでした。下の「プロンプトを見る」から、長押しでコピーしてください。'),
    )

  const placed = useMemo(() => (src ? placeIn(src, ym) : null), [src, ym])
  const reads = new Map(placed?.reads)
  for (const [d, r] of edits) {
    if (!d.startsWith(ym)) continue
    if (r) reads.set(d, r)
    else reads.delete(d)
  }
  const list = changed(reads, data.days)
  // 登録から消したシフトも、カレンダーには残っているので、消したものも含めて探す
  const now = (d: DateStr) => data.shiftPresets.find((p) => p.id === data.days.find((x) => x.id === d)?.shiftIds[0])
  const none = monthGrid(ym).filter((d) => d.startsWith(ym) && !reads.has(d)).length
  const bad = [...reads.values()].filter((r) => !r.id).length

  const pick = (r: Read | null) => {
    setEdits(new Map(edits).set(open as DateStr, r))
    setOpen('')
  }
  const save = () => {
    store.save('days', ...list)
    onDone(ym)
  }

  return (
    <>
      <section className="panel page" aria-label="シフトをまとめて入れる">
        <div className="top">
          <button aria-label="閉じる" onClick={close}>
            ✕
          </button>
          {src && (
            <button className="m" disabled={!list.length} onClick={save}>
              保存
            </button>
          )}
        </div>
        {!src || !placed ? (
          <div className="fb">
            <h2>シフトをまとめて入れる</h2>
            {busy && <p role="status">{busy}</p>}
            {error && (
              <p className="err" role="alert">
                {error}
              </p>
            )}
            <h3>スクショから読み取る</h3>
            <p className="note">1か月分のカレンダーが写ったスクショを選んでください。画像はこの端末の中だけで読み、どこにも送りません。</p>
            <div className="go">
              <button className="m" disabled={!!busy} onClick={() => shot.current!.click()}>
                スクショを選ぶ
              </button>
            </div>
            <h3>外部 AI を使う（ChatGPT、Gemini、Claude など）</h3>
            <p className="note">プロンプトをコピーして、スクショと一緒に AI に送り、返ってきた答えを下に貼り付けてください。スクショに患者さんの名前などが写っていないか、確かめてから送ってください。</p>
            <div className="go">
              <button onClick={copy}>プロンプトをコピー</button>
            </div>
            {note && <p role="status">{note}</p>}
            <details>
              <summary>プロンプトを見る</summary>
              <p className="pre raw">{prompt}</p>
            </details>
            <textarea className="memo" rows={5} aria-label="AI の答え" placeholder="AI の答えを貼り付ける" value={text} onChange={(e) => setText(e.target.value)} />
            <div className="go">
              <button disabled={!!busy} onClick={() => json.current!.click()}>JSON ファイルを選ぶ</button>
              <button className="m" disabled={!text.trim() || !!busy} onClick={() => fromText(text)}>
                答えを読み込む
              </button>
            </div>
            <input
              ref={shot}
              type="file"
              accept="image/*"
              aria-label="スクショ"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void fromShot(f)
              }}
            />
            <input
              ref={json}
              type="file"
              accept=".json,.txt,application/json,text/plain"
              aria-label="JSON ファイル"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void f.text().then(fromText)
              }}
            />
          </div>
        ) : (
          <div className="fb">
            <h2>
              <button aria-haspopup="dialog" onClick={() => setOpen('month')}>
                {parts(`${ym}-01`).y}年{parts(`${ym}-01`).m}月<small aria-hidden="true">▾</small>
              </button>
            </h2>
            {!src.ym && <p className="err">何月のシフトか読み取れませんでした。違うときは、上の年月を押して選んでください。</p>}
            {!placed.fits && <p className="err">スクショの日付と曜日の並びが、この月と合いません。上の年月を押して選び直してください。</p>}
            {placed.lost > 0 && <p className="err">この月に無い日が{placed.lost}日分あり、それは入りません。</p>}
            {src.cells && src.first === null && <p className="err">日付の数字を読み取れなかったので、週がずれているかもしれません。確かめてください。</p>}
            <p className="note">
              {reads.size}日分のうち、{list.length}日分が変わります。{none > 0 && `${none}日分はシフトが見つからず、今のままです。`}日付を押すと直せます。
            </p>
            <div className="wd" aria-hidden="true">
              {[...WEEK].map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <div className="imp">
              {monthGrid(ym).map((d) => {
                if (!d.startsWith(ym)) return <span key={d} />
                const r = reads.get(d)
                const old = now(d)
                const p = presets.find((x) => x.id === r?.id) ?? old
                const over = !!(r?.id && old && old.id !== r.id)
                const w = weekday(d)
                const label = [dateText(d), p?.name, r && !r.id && '読み取れない', over && `今は${old!.name}`].filter(Boolean).join(' ')
                return (
                  <button key={d} data-day={d} aria-label={label} onClick={() => setOpen(d)}>
                    <span className={holiday(d) || w === 0 ? 'hol' : w === 6 ? 'sat' : ''}>
                      {parts(d).d}
                      {over && <i className="dot" />}
                      {r && !r.id && <b className="x">×</b>}
                    </span>
                    {p && (
                      <span className={r?.id ? 's' : 's keep'} style={paint(p.color)}>
                        {p.name}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            <ul className="key">
              <li>
                <i className="dot" /> 今入っているシフトが、別のシフトに変わる日
              </li>
              <li>
                <b className="x">×</b> 読み取れなかった日{bad > 0 && `（${bad}日）`}。直さなければ今のまま
              </li>
              <li>薄い色は、今入っているシフトのままの日</li>
            </ul>
            <div className="go">
              <button onClick={() => setSrc(null)}>選び直す</button>
            </div>
          </div>
        )}
      </section>
      {open === 'month' && (
        <MonthPicker
          ym={ym}
          onPick={(to) => {
            setYm(to)
            setOpen('')
          }}
          onClose={() => setOpen('')}
        />
      )}
      {open && open !== 'month' && (
        <Sheet title={<b>{dateText(open)}</b>} onClose={() => setOpen('')}>
          {reads.get(open)?.id === null && (
            <p className="err">{/[^?？\s]/.test(reads.get(open)!.raw) ? `「${reads.get(open)!.raw}」は、登録したシフトに見つかりません。` : '文字を読み取れませんでした。'}</p>
          )}
          <p className="note">今入っているシフト: {now(open)?.name ?? 'なし'}</p>
          <div className="ps">
            {presets
              .filter((p) => !p.hidden || p.id === reads.get(open)?.id)
              .map((p) => (
                <button key={p.id} style={paint(p.color)} aria-pressed={p.id === reads.get(open)?.id} onClick={() => pick({ id: p.id, raw: p.name })}>
                  {p.name}
                </button>
              ))}
          </div>
          <div className="go">
            <button onClick={() => pick(null)}>入れない（今のまま）</button>
          </div>
        </Sheet>
      )}
    </>
  )
}
