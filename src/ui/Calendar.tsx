import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { addDays, monthGrid, parts, weekday } from '../logic/date.ts'
import { dateText, NO_TITLE, WEEK } from '../logic/event.ts'
import { holiday, holidays } from '../logic/holiday.ts'
import { layoutWeek } from '../logic/layout.ts'
import type { Bar } from '../logic/layout.ts'
import { occurrences } from '../logic/repeat.ts'
import type { AllData, DateStr } from '../logic/types.ts'
import { paint } from './parts.tsx'

/** 入力中のカレンダーの見せ方 */
export type Mode = 'all' | 'near' | 'week'
const HOLIDAY_COLOR = '#0b8043'
/** 日付の行と、予定1段の高さ（px）。style.css の .bars・.ev と合わせる */
const HEAD = 25
const ROW = 18

interface Props {
  data: AllData
  ym: string
  sel: DateStr
  today: DateStr
  mode: Mode
  marked: boolean
  onPick: (d: DateStr) => void
  onMonth: (n: number) => void
}

export function Calendar({ data, ym, sel, today, mode, marked, onPick, onMonth }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const [height, setHeight] = useState(0)
  useLayoutEffect(() => {
    const el = box.current!
    const read = () => setHeight(el.clientHeight)
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const weeks = useMemo(() => {
    const sunday = addDays(sel, -weekday(sel))
    if (mode === 'week') return [sunday]
    if (mode === 'near') return [addDays(sunday, -7), sunday, addDays(sunday, 7)]
    return monthGrid(ym).filter((_, i) => i % 7 === 0)
  }, [mode, sel, ym])

  const from = weeks[0]
  const to = addDays(weeks[weeks.length - 1], 6)
  const bars = useMemo<Bar[]>(() => {
    const ev = occurrences(data.events, from, to).map((o) => ({
      key: `${o.event.id}/${o.start}`,
      title: o.event.title || NO_TITLE,
      color: o.event.color,
      start: o.start,
      end: o.end,
    }))
    const hol = holidays(from, to).map((h) => ({
      key: `holiday/${h.date}`,
      title: h.name,
      color: HOLIDAY_COLOR,
      start: h.date,
      end: h.date,
    }))
    return [...ev.filter((b) => b.start < b.end), ...hol, ...ev.filter((b) => b.start === b.end)]
  }, [data.events, from, to])

  const days = useMemo(() => new Map(data.days.map((d) => [d.id, d])), [data.days])
  const shifts = useMemo(() => new Map(data.shiftPresets.map((p) => [p.id, p])), [data.shiftPresets])
  // 低い画面でも、予定か「+n」のどちらかは必ず出す
  const rows = Math.max(1, Math.floor((height / weeks.length - HEAD) / ROW))

  return (
    <>
      <div className="wd" aria-hidden="true">
        {[...WEEK].map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div
        ref={box}
        className={`cal show-${mode}`}
        onTouchStart={(e) => {
          touch.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
        }}
        onTouchEnd={(e) => {
          if (!touch.current) return
          const dx = e.changedTouches[0].clientX - touch.current.x
          const dy = e.changedTouches[0].clientY - touch.current.y
          touch.current = null
          if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) onMonth(dx < 0 ? 1 : -1)
        }}
      >
        {weeks.map((w) => {
          const { shown, more } = layoutWeek(bars, w, rows)
          return (
            <div className="week" key={w}>
              {more.map((n, i) => {
                const d = addDays(w, i)
                const shift = shifts.get(days.get(d)?.shiftIds[0] ?? '')
                const count = bars.filter((b) => b.start <= d && d <= b.end && !b.key.startsWith('holiday/')).length
                const cls = ['day', marked && d === sel && 'sel', d.slice(0, 7) !== ym && 'off', d === today && 'today']
                const label = [dateText(d), holiday(d), shift?.name, `予定${count}件`].filter(Boolean).join(' ')
                return (
                  <button key={d} data-date={d} className={cls.filter(Boolean).join(' ')} aria-label={label} onClick={() => onPick(d)}>
                    <span className="h">
                      <span className={holiday(d) ? 'd hol' : 'd'}>{parts(d).d}</span>
                      {shift && (
                        <span className="s" style={paint(shift.color)}>
                          {shift.name}
                        </span>
                      )}
                    </span>
                    {n > 0 && (
                      <span className="more" style={{ top: HEAD + (rows - 1) * ROW }}>
                        +{n}
                      </span>
                    )}
                  </button>
                )
              })}
              <div className="bars" aria-hidden="true">
                {shown.map((b) => (
                  <span
                    key={b.key}
                    className="ev"
                    style={{ ...paint(b.color), gridColumn: `${b.col + 1} / span ${b.span}`, gridRow: b.lane + 1 }}
                  >
                    {b.title}
                  </span>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
