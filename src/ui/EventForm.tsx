import type { ReactNode } from 'react'
import { parts, weekday } from '../logic/date.ts'
import { dateText, moveStart, newRepeat, nthText, toggleWeekday, unitOf, WEEK } from '../logic/event.ts'
import type { CalEvent, DateStr, Freq, Repeat } from '../logic/types.ts'

const FREQ: [Freq | '', string][] = [
  ['', '繰り返さない'],
  ['daily', '毎日'],
  ['weekly', '毎週'],
  ['monthly', '毎月'],
  ['yearly', '毎年'],
]
// TODO: [ASSUMPTION] 間隔と回数の上限
const MAX = 999
const whole = (s: string) => Math.min(MAX, Math.max(1, Math.floor(Number(s)) || 1))

interface Props {
  ev: CalEvent
  color: { color: string; name: string }
  error: string
  onChange: (e: CalEvent) => void
  onColor: () => void
  onSave: () => void
  onDelete: () => void
  onClose: () => void
}

export function EventForm({ ev, color, error, onChange, onColor, onSave, onDelete, onClose }: Props) {
  const set = (part: Partial<CalEvent>) => onChange({ ...ev, ...part })
  const r = ev.repeat
  const rep = (part: Partial<Repeat>) => set({ repeat: { ...r!, ...part } })
  return (
    <form
      className="panel page"
      aria-label={ev.id ? '予定を編集' : '予定を追加'}
      onSubmit={(e) => {
        e.preventDefault()
        onSave()
      }}
    >
      <div className="top">
        <button type="button" aria-label="閉じる" onClick={onClose}>
          ✕
        </button>
        <button className="m">保存</button>
      </div>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <input className="title" value={ev.title} placeholder="タイトルを追加" aria-label="タイトル" onChange={(e) => set({ title: e.target.value })} />
      <Section icon="M12 7v5l3 2 M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18">
        <DateField label="開始" value={ev.startDate} onChange={(d) => onChange(moveStart(ev, d))} />
        <DateField label="終了" value={ev.endDate} onChange={(d) => set({ endDate: d })} />
      </Section>
      <Section icon="M20 4v5h-5 M19.5 9A8 8 0 1 0 20 14">
        <select aria-label="繰り返し" value={r?.freq ?? ''} onChange={(e) => set({ repeat: e.target.value ? newRepeat(e.target.value as Freq) : null })}>
          {FREQ.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        {r && (
          <>
            <label className="f">
              <span>間隔</span>
              <span className="num">
                <input type="number" inputMode="numeric" min={1} max={MAX} value={r.interval} onChange={(e) => rep({ interval: whole(e.target.value) })} />
                {unitOf(r)}ごと
              </span>
            </label>
            {r.freq === 'weekly' && (
              <div className="f">
                <span>曜日</span>
                <div className="wds">
                  {[...WEEK].map((w, i) => (
                    <button
                      type="button"
                      key={w}
                      aria-pressed={(r.weekdays.length ? r.weekdays : [weekday(ev.startDate)]).includes(i)}
                      onClick={() => set({ repeat: toggleWeekday(r, ev.startDate, i) })}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {r.freq === 'monthly' && (
              <label className="f">
                <span>毎月の</span>
                <select value={r.monthlyBy} onChange={(e) => rep({ monthlyBy: e.target.value as Repeat['monthlyBy'] })}>
                  <option value="date">{Number(ev.startDate.slice(8))}日</option>
                  <option value="weekday">{nthText(ev.startDate)}</option>
                </select>
              </label>
            )}
            <label className="f">
              <span>終わり</span>
              <select
                value={r.until ? 'until' : r.count ? 'count' : ''}
                onChange={(e) =>
                  rep({ until: e.target.value === 'until' ? ev.startDate : null, count: e.target.value === 'count' ? 10 : null })
                }
              >
                <option value="">なし</option>
                <option value="until">日付で決める</option>
                <option value="count">回数で決める</option>
              </select>
            </label>
            {r.until && (
              <label className="f">
                <span>この日まで</span>
                <input type="date" value={r.until} onChange={(e) => e.target.value && rep({ until: e.target.value })} />
              </label>
            )}
            {r.count && (
              <label className="f">
                <span>回数</span>
                <span className="num">
                  <input type="number" inputMode="numeric" min={1} max={MAX} value={r.count} onChange={(e) => rep({ count: whole(e.target.value) })} />回
                </span>
              </label>
            )}
          </>
        )}
      </Section>
      <button type="button" className="sec" aria-label={`色 ${color.name}`} onClick={onColor}>
        <i className="sw" style={{ background: color.color }} />
        <span className="line">
          <span>{color.name || '色'}</span>
          <span aria-hidden="true">›</span>
        </span>
      </button>
      <Section icon="M4 7h16 M4 12h16 M4 17h10">
        <textarea rows={4} placeholder="メモを追加" aria-label="メモ" value={ev.memo} onChange={(e) => set({ memo: e.target.value })} />
      </Section>
      {ev.id && (
        <div className="go">
          <button type="button" onClick={onDelete}>
            削除
          </button>
        </div>
      )}
    </form>
  )
}

const Section = ({ icon, children }: { icon: string; children: ReactNode }) => (
  <div className="sec">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={icon} />
    </svg>
    <div>{children}</div>
  </div>
)

/** 曜日まで見せたいので、文字の上に透明な日付入力を重ね、押すと端末の日付選びを開く */
const DateField = ({ label, value, onChange }: { label: string; value: DateStr; onChange: (d: DateStr) => void }) => (
  <label className="line date">
    <small>{label}</small>
    <span>
      {parts(value).y}年{dateText(value)}
    </span>
    <input
      type="date"
      required
      aria-label={`${label}日`}
      value={value}
      onChange={(e) => e.target.value && onChange(e.target.value)}
      onClick={(e) => {
        // PC では右端の印を押さないと開かないので、自分で開く。開けない端末では標準の動きに任せる
        try {
          e.currentTarget.showPicker()
        } catch {}
      }}
    />
  </label>
)
