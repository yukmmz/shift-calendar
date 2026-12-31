import { useLayoutEffect, useRef, useState } from 'react'
import { useEscape } from './parts.tsx'

/** 1行の高さ（px）と、選択中の行の上下に見せる行数。style.css の .wheel と合わせる */
const ITEM = 44
const SIDE = 2
// TODO: [ASSUMPTION] 選べる年の範囲
const FIRST_YEAR = 2000
const LAST_YEAR = 2100
const YEARS = Array.from({ length: LAST_YEAR - FIRST_YEAR + 1 }, (_, i) => `${FIRST_YEAR + i}年`)
/** 12月の次に1月が続いて見えるよう、12か月を繰り返して並べ、真ん中から始める */
const LOOPS = 21
const MONTHS = Array.from({ length: 12 * LOOPS }, (_, i) => `${(i % 12) + 1}月`)
const MIDDLE = 12 * ((LOOPS - 1) / 2)
const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n))

interface WheelProps {
  label: string
  items: string[]
  index: number
  onIndex: (i: number) => void
}
function Wheel({ label, items, index, onIndex }: WheelProps) {
  const box = useRef<HTMLDivElement>(null)
  const read = () => clamp(Math.round(box.current!.scrollTop / ITEM), items.length - 1)
  // 指で回している途中は動かさず、ボタンなど外から変わったときだけ位置を合わせる
  useLayoutEffect(() => {
    if (read() !== index) box.current!.scrollTop = index * ITEM
  })
  return (
    <div
      ref={box}
      className="wheel"
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={parseInt(items[index])}
      aria-valuetext={items[index]}
      onScroll={() => read() !== index && onIndex(read())}
      onClick={(e) => {
        const y = e.clientY - box.current!.getBoundingClientRect().top + box.current!.scrollTop
        onIndex(clamp(Math.floor(y / ITEM) - SIDE, items.length - 1))
      }}
    >
      {items.map((t, i) => (
        <div key={i} className={i === index ? 'on' : ''}>
          {t}
        </div>
      ))}
    </div>
  )
}

/** 年月の移動。ym は 'YYYY-MM' */
export function MonthPicker({ ym, onPick, onClose }: { ym: string; onPick: (ym: string) => void; onClose: () => void }) {
  const [year, setYear] = useState(() => clamp(Number(ym.slice(0, 4)) - FIRST_YEAR, YEARS.length - 1))
  const [month, setMonth] = useState(() => MIDDLE + Number(ym.slice(5)) - 1)
  useEscape(onClose)
  /** 1か月ずらす。年をまたげば年も動かす */
  const step = (n: number) => {
    const total = clamp(year * 12 + (month % 12) + n, YEARS.length * 12 - 1)
    setYear(Math.floor(total / 12))
    setMonth(MIDDLE + (total % 12))
  }
  return (
    <div className="veil center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dlg" role="dialog" aria-modal="true" aria-label="年月の移動">
        <div className="pt">
          <button aria-label="1か月前" onClick={() => step(-1)}>
            ‹
          </button>
          <b className="mid">年月の移動</b>
          <button aria-label="1か月後" onClick={() => step(1)}>
            ›
          </button>
        </div>
        <div className="wheels">
          <Wheel label="年" items={YEARS} index={year} onIndex={setYear} />
          <Wheel label="月" items={MONTHS} index={month} onIndex={setMonth} />
        </div>
        <div className="go">
          <button onClick={onClose}>キャンセル</button>
          <button className="m" onClick={() => onPick(`${FIRST_YEAR + year}-${String((month % 12) + 1).padStart(2, '0')}`)}>
            移動
          </button>
        </div>
      </div>
    </div>
  )
}
