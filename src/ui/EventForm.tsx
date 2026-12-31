import { weekday } from '../logic/date.ts'
import { COLORS, moveStart, newRepeat, nthText, toggleWeekday, unitOf, WEEK } from '../logic/event.ts'
import type { CalEvent, Freq, Repeat } from '../logic/types.ts'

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
  error: string
  onChange: (e: CalEvent) => void
  onSave: () => void
  onDelete: () => void
}

export function EventForm({ ev, error, onChange, onSave, onDelete }: Props) {
  const set = (part: Partial<CalEvent>) => onChange({ ...ev, ...part })
  const r = ev.repeat
  const rep = (part: Partial<Repeat>) => set({ repeat: { ...r!, ...part } })
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSave()
      }}
    >
      <input className="title" value={ev.title} placeholder="タイトルを追加" aria-label="タイトル" onChange={(e) => set({ title: e.target.value })} />
      <label className="chk">
        <span>終日</span>
        <input type="checkbox" checked={ev.allDay} onChange={(e) => set({ allDay: e.target.checked })} />
      </label>
      <div className="f">
        <span>開始</span>
        <div className={ev.allDay ? '' : 'two'}>
          <input type="date" required aria-label="開始日" value={ev.startDate} onChange={(e) => e.target.value && onChange(moveStart(ev, e.target.value, ev.startTime))} />
          {!ev.allDay && (
            <input type="time" aria-label="開始時刻" value={ev.startTime} onChange={(e) => onChange(moveStart(ev, ev.startDate, e.target.value))} />
          )}
        </div>
      </div>
      <div className="f">
        <span>終了</span>
        <div className={ev.allDay ? '' : 'two'}>
          <input type="date" required aria-label="終了日" value={ev.endDate} onChange={(e) => e.target.value && set({ endDate: e.target.value })} />
          {!ev.allDay && <input type="time" aria-label="終了時刻" value={ev.endTime} onChange={(e) => set({ endTime: e.target.value })} />}
        </div>
      </div>
      <label className="f">
        <span>繰り返し</span>
        <select value={r?.freq ?? ''} onChange={(e) => set({ repeat: e.target.value ? newRepeat(e.target.value as Freq) : null })}>
          {FREQ.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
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
      <div className="f">
        <span>色</span>
        <div className="cols">
          {COLORS.map((c, i) => (
            <button type="button" key={c} aria-label={`色${i + 1}`} aria-pressed={c === ev.color} onClick={() => set({ color: c })}>
              <i style={{ background: c }} />
            </button>
          ))}
        </div>
      </div>
      <label className="f">
        <span>場所</span>
        <input value={ev.location} onChange={(e) => set({ location: e.target.value })} />
      </label>
      <label className="f">
        <span>メモ</span>
        <textarea rows={2} value={ev.memo} onChange={(e) => set({ memo: e.target.value })} />
      </label>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <div className="go">
        {ev.id && (
          <button type="button" onClick={onDelete}>
            削除
          </button>
        )}
        <button className="m">保存</button>
      </div>
    </form>
  )
}
