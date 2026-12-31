/** スクショの画素から、シフトの帯の位置と文字の形を取り出す。どのシフトかは文字の形だけで決め、色は使わない */
export interface Pixels {
  width: number
  height: number
  data: ArrayLike<number>
}
/** 文字の濃さ（0〜1）。文字のある範囲だけを切り出したもの */
export interface Ink {
  /** 切り出した左端 */
  x: number
  w: number
  h: number
  v: Float32Array
}
export interface Mark {
  week: number
  col: number
  /** 帯の上端 */
  top: number
  ink: Ink
}
interface Run {
  col: number
  top: number
  bottom: number
}

const at = (p: Pixels, x: number, y: number) => (Math.round(y) * p.width + Math.round(x)) * 4
const gap = (p: Pixels, a: number, b: number) =>
  Math.max(Math.abs(p.data[a] - p.data[b]), Math.abs(p.data[a + 1] - p.data[b + 1]), Math.abs(p.data[a + 2] - p.data[b + 2]))

/** 一番多い色（背景）の画素の位置 */
function background(p: Pixels): number {
  const count = new Map<number, number>()
  let best = 0
  let most = 0
  for (let i = 0; i < p.width * p.height; i += 97) {
    const k = i * 4
    const key = ((p.data[k] >> 3) << 10) | ((p.data[k + 1] >> 3) << 5) | (p.data[k + 2] >> 3)
    const n = (count.get(key) ?? 0) + 1
    count.set(key, n)
    if (n > most) {
      most = n
      best = k
    }
  }
  return best
}

// TODO: [ASSUMPTION] 帯とみなす条件。1マスの幅を1とした高さと、背景との色の差（0〜255）
const THIN = 0.14
const THICK = 0.5
const DIFF = 15
const SAME = 24
const STEP = 40
const EDGE = 20

// TODO: [ASSUMPTION] ここから下の割合（帯の端・週の間隔のずれ・文字のすき間・見出しや日付の位置と大きさ）と色の差は、手元のスクショと合成画像で読めるように決めた
/** 7列のどこかで、マスの左右の端まで同じ色で塗られた横長の帯を探す */
function runs(p: Pixels): Run[] {
  const cw = p.width / 7
  const bg = background(p)
  const out: Run[] = []
  for (let col = 0; col < 7; col++) {
    const l = (col + 0.07) * cw
    const r = (col + 0.93) * cw
    let top = -1
    for (let y = 0; y <= p.height; y++) {
      const a = y < p.height ? at(p, l, y) : -1
      const filled = a >= 0 && gap(p, a, bg) > DIFF && gap(p, at(p, r, y), bg) > DIFF
      const goes = filled && top >= 0 && gap(p, a, at(p, l, y - 1)) < STEP
      if (goes) continue
      const mid = (top + y) / 2
      if (top >= 0 && y - top > THIN * cw && y - top < THICK * cw && gap(p, at(p, l, mid), at(p, r, mid)) < SAME) out.push({ col, top, bottom: y - 1 })
      top = filled ? y : -1
    }
  }
  // 今日の日付の地の色は、帯のすぐ上に並ぶ。下にある方が帯
  return out.filter((a) => !out.some((b) => b.col === a.col && b.top > a.bottom && b.top - a.bottom < 0.1 * cw))
}

/** 週は等間隔に並ぶので、一番多くの帯が乗る「最初の位置と間隔」を選ぶ。今日の印など、間隔から外れた帯は捨てる */
function weeks(list: Run[], cw: number): { run: Run; week: number }[] {
  const near = 0.08 * cw
  let best: { run: Run; week: number }[] = []
  let wide = 0
  const tops = [...new Set(list.map((r) => r.top))].sort((a, b) => a - b)
  for (const first of tops) {
    for (const next of tops) {
      for (const k of [1, 2]) {
        const step = (next - first) / k
        if (step < 0.5 * cw) continue
        const hit = list.flatMap((run) => {
          const week = Math.round((run.top - first) / step)
          return week >= 0 && week < 6 && Math.abs(run.top - first - week * step) < near ? [{ run, week }] : []
        })
        if (hit.length > best.length || (hit.length === best.length && step > wide)) {
          best = hit
          wide = step
        }
      }
    }
  }
  if (best.length) return best
  // 1週分しか入っていない
  for (const first of tops) {
    const hit = list.filter((r) => Math.abs(r.top - first) < near)
    if (hit.length > best.length) best = hit.map((run) => ({ run, week: 0 }))
  }
  return best
}

/** 矩形の中の文字。塗りの色から離れているほど濃いとみなすので、白い文字でも黒い文字でもよい */
export function inkOf(p: Pixels, x0: number, y0: number, x1: number, y1: number, base: number): Ink | null {
  const W = Math.floor(x1 - x0)
  const H = Math.floor(y1 - y0)
  const v = new Float32Array(W * H)
  let max = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) max = Math.max(max, (v[y * W + x] = gap(p, at(p, x0 + x, y0 + y), base)))
  if (max < DIFF) return null
  let l = W
  let r = -1
  let t = H
  let b = -1
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      v[y * W + x] /= max
      if (v[y * W + x] < 0.5) continue
      l = Math.min(l, x)
      r = Math.max(r, x)
      t = Math.min(t, y)
      b = Math.max(b, y)
    }
  }
  const w = r - l + 1
  const h = b - t + 1
  const cut = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cut[y * w + x] = v[(y + t) * W + x + l]
  return { x: l, w, h, v: cut }
}

export function findMarks(p: Pixels): Mark[] {
  const cw = p.width / 7
  return weeks(runs(p), cw).flatMap(({ run, week }) => {
    const l = (run.col + 0.1) * cw
    const r = (run.col + 0.9) * cw
    const base = at(p, l, (run.top + run.bottom) / 2)
    // 帯の上下の縁はにじんで文字と紛らわしいので、塗りの色に落ち着く行まで詰める
    const edge = (y: number) => gap(p, at(p, l, y), base) > EDGE && gap(p, at(p, r, y), base) > EDGE
    let { top, bottom } = run
    while (top < bottom && edge(top)) top++
    while (bottom > top && edge(bottom)) bottom--
    const ink = bottom - top > THIN * cw * 0.6 ? inkOf(p, l, top + 1, r, bottom, base) : null
    return ink ? [{ week, col: run.col, top: run.top, ink }] : []
  })
}

const N = 32
// TODO: [ASSUMPTION] 文字の位置のずれとして許す幅
const SLIDE = 3
const done = new WeakMap<Ink, { w: number; v: Float32Array }>()
/** 高さを N にそろえ、少しぼかす。画像のにじみや、書体の太さの違いを吸収する。同じ文字を何度も比べるので結果を覚えておく */
function fit(a: Ink): { w: number; v: Float32Array } {
  const old = done.get(a)
  if (old) return old
  const w = Math.max(6, Math.round((N * a.w) / a.h))
  const out = new Float32Array(w * N)
  const bx = a.w / w
  const by = a.h / N
  for (let y = 0; y < N; y++) {
    const y0 = Math.max(0, Math.floor((y - 0.7) * by))
    const y1 = Math.min(a.h, Math.max(y0 + 1, Math.ceil((y + 1.7) * by)))
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, Math.floor((x - 0.7) * bx))
      const x1 = Math.min(a.w, Math.max(x0 + 1, Math.ceil((x + 1.7) * bx)))
      let sum = 0
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) sum += a.v[j * a.w + i]
      out[y * w + x] = sum / ((x1 - x0) * (y1 - y0))
    }
  }
  const fitted = { w, v: out }
  done.set(a, fitted)
  return fitted
}

/** 見本。cuts は1文字ごとの左右の端（幅を1とした割合） */
export interface Sample {
  name: string
  ink: Ink
  cuts: [number, number][]
}

/** 同じ幅の範囲どうしの相関（1で同じ形） */
function same(a: Float32Array, aw: number, ax: number, b: Float32Array, bw: number, bx: number, w: number): number {
  const n = w * N
  let ma = 0
  let mb = 0
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < w; x++) {
      ma += a[y * aw + ax + x] / n
      mb += b[y * bw + bx + x] / n
    }
  }
  let ab = 0
  let aa = 0
  let bb = 0
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < w; x++) {
      const p = a[y * aw + ax + x] - ma
      const q = b[y * bw + bx + x] - mb
      ab += p * q
      aa += p * p
      bb += q * q
    }
  }
  return ab / Math.sqrt(aa * bb || 1)
}

/**
 * 読み取った文字が見本とどれだけ似ているか（1で同じ）。1文字ずつ、少し左右にずらしながら比べ、一番似ていない文字の点を採る。
 * 全体で比べると「準夜」と「深夜」のように、半分が同じ名前を取り違える。
 * floor に届かないと分かったら、残りを比べずに 0 を返す
 */
export function likeness(ink: Ink, s: Sample, floor = 0): number {
  const ra = ink.w / ink.h
  const rb = s.ink.w / s.ink.h
  const ratio = Math.min(ra, rb) / Math.max(ra, rb)
  if (ratio < 0.6) return 0
  const { w: aw, v: a } = fit(ink)
  const { w, v: b } = fit(s.ink)
  let worst = 1
  for (const [l, r] of s.cuts) {
    // 「1」のような細い文字は、ほかの文字の一部とも合ってしまうので、まわりの空きも含めて比べる
    const more = Math.max(0, N * 0.6 - (r - l) * w) / 2
    const x = Math.max(0, Math.round(l * w - more))
    const cw = Math.min(w, Math.round(r * w + more), x + aw) - x
    // 見本と字間が違うことがあるので、左端からと右端からの位置の間と、その前後も試す
    const from = Math.max(0, Math.min(x, x + aw - w) - SLIDE)
    const to = Math.min(aw - cw, Math.max(x, x + aw - w) + SLIDE)
    let best = 0
    for (let at = from; at <= to; at++) best = Math.max(best, same(a, aw, at, b, w, x, cw))
    worst = Math.min(worst, best)
    if (worst * Math.sqrt(ratio) < floor) return 0
  }
  return worst * Math.sqrt(ratio)
}

/** 文字の並びを、すき間で1文字ずつに分けて読む。似ている見本が無い文字は「?」、広いすき間は空白にする */
export function readText(ink: Ink, list: Sample[]): string {
  let out = ''
  let from = -1
  let end = -1
  for (let x = 0; x <= ink.w; x++) {
    let on = false
    for (let y = 0; y < ink.h && x < ink.w; y++) on ||= ink.v[y * ink.w + x] > 0.4
    if (on && from < 0) from = x
    if (on || from < 0) continue
    if (end >= 0 && from - end > ink.h * 0.35) out += ' '
    const w = x - from
    const rows = Array.from({ length: ink.h }, (_, y) => y).filter((y) => ink.v.subarray(y * ink.w + from, y * ink.w + x).some((v) => v > 0.4))
    const h = rows[rows.length - 1] - rows[0] + 1
    const v = new Float32Array(w * h)
    for (let y = 0; y < h; y++) v.set(ink.v.subarray((y + rows[0]) * ink.w + from, (y + rows[0]) * ink.w + x), y * w)
    const glyph = { x: 0, w, h, v }
    let name = '?'
    let most = 0.6
    for (const s of list) {
      const score = likeness(glyph, s, most)
      if (score > most) {
        most = score
        name = s.name
      }
    }
    out += name
    end = x
    from = -1
  }
  return out
}

/** 見出しの年月。読めなければ null */
export function readMonth(p: Pixels, bottom: number, list: Sample[]): string | null {
  const bg = background(p)
  const l = Math.round(p.width * 0.2)
  const r = Math.round(p.width * 0.8)
  let top = -1
  for (let y = 0; y <= bottom; y++) {
    let on = false
    for (let x = l; x < r && y < bottom; x += 2) on ||= gap(p, at(p, x, y), bg) > 60
    if (on && top < 0) top = y
    if (on || top < 0) continue
    const h = y - top
    if (h > p.width * 0.015 && h < p.width * 0.1) {
      const ink = inkOf(p, l, top, r, y, bg)
      const m = ink && /(20\d\d)\D{0,3}[^\d?](\d{1,2})(?![\d?])/.exec(readText(ink, list))
      if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${m[2].padStart(2, '0')}`
    }
    top = -1
  }
  return null
}

/** 帯の上に書かれた日付の数字。1日が「12/1」と書かれていてもよい */
export function readDay(p: Pixels, m: Mark, list: Sample[]): number | null {
  const cw = p.width / 7
  const y0 = m.top - 0.29 * cw
  const y1 = m.top - 0.04 * cw
  if (y0 < 0) return null
  const x0 = (m.col + 0.1) * cw
  const ink = inkOf(p, x0, y0, (m.col + 0.9) * cw, y1, at(p, x0, (y0 + y1) / 2))
  const n = ink && /^(?:\d{1,2}\/)?(\d{1,2})$/.exec(readText(ink, list))
  return n && +n[1] >= 1 && +n[1] <= 31 ? +n[1] : null
}

/**
 * 月カレンダーの何週目かを、日付の数字の多数決で決める。帯の無い週があると、帯の並びだけでは何週目か分からないため。
 * first は1日の曜日（0=日）。数字が読めなければ null で、最初の帯を1週目とみなす
 */
export function place<T extends { week: number; col: number; day: number | null }>(marks: T[]): { first: number | null; cells: T[] } {
  let most = 0
  let step = 1
  let shift = 0
  for (const k of [1, 2, 3, 4, 5]) {
    const votes = new Map<number, number>()
    for (const m of marks) {
      if (m.day === null) continue
      const s = m.week * k * 7 + m.col - m.day
      const n = (votes.get(s) ?? 0) + 1
      votes.set(s, n)
      if (n > most) {
        most = n
        step = k
        shift = s
      }
    }
  }
  if (!most || most < marks.length / 3) return { first: null, cells: marks }
  const first = (((shift + 1) % 7) + 7) % 7
  return { first, cells: marks.map((m) => ({ ...m, week: m.week * step + (first - 1 - shift) / 7 })) }
}
