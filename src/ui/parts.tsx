import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { textOn } from '../logic/shift.ts'

export const paint = (color: string): CSSProperties => ({ background: color, color: textOn(color) })

// TODO: [ASSUMPTION] 手が止まったとみなす時間（ミリ秒）
const WAIT = 600
/**
 * 文字入力の下書き。1文字ごとに保存すると無料枠の書き込みを使いすぎるので、
 * 手が止まったとき・欄を離れたとき・画面が隠れたときにまとめて保存する
 */
export function useDraft(value: string, commit: (v: string) => void) {
  const [draft, setDraft] = useState<string | null>(null)
  const latest = useRef<{ v: string | null; commit: typeof commit; timer: number }>({ v: null, commit, timer: 0 })
  latest.current.commit = commit
  const flush = useRef(() => {
    const l = latest.current
    clearTimeout(l.timer)
    if (l.v === null) return
    const v = l.v
    l.v = null
    l.commit(v)
    setDraft(null)
  }).current
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      flush()
    }
  }, [flush])
  return {
    value: draft ?? value,
    onChange: (e: { target: { value: string } }) => {
      const l = latest.current
      l.v = e.target.value
      setDraft(l.v)
      clearTimeout(l.timer)
      l.timer = window.setTimeout(flush, WAIT)
    },
    onBlur: flush,
  }
}

export function useEscape(onClose: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [onClose])
}

export function Sheet({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  useEscape(onClose)
  return (
    <div className="veil" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true">
        <div className="pt">
          {title}
          <button onClick={onClose}>閉じる</button>
        </div>
        {children}
      </div>
    </div>
  )
}
