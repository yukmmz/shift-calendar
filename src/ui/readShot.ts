import { weekday } from '../logic/date.ts'
import { findShift, plain } from '../logic/importShift.ts'
import type { Source } from '../logic/importShift.ts'
import { findMarks, inkOf, likeness, place, readDay, readMonth } from '../logic/shot.ts'
import type { Ink, Sample } from '../logic/shot.ts'

// TODO: [ASSUMPTION] 画像の幅、見本の文字の大きさ（px）、下で使う見本の太さは、手元の画像で読めるように決めた
/** 読み取りに使う画像の幅。大きいスクショは縮め、小さいものは広げて、文字の大きさをそろえる */
const WIDTH = 1170
const SIZE = 64
/** 見本を描く書体。スクショの書体は分からないので、端末の標準の書体を使う */
export const FAMILIES = ['system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif']
const MARKS = [...'0123456789/年月']
// TODO: [ASSUMPTION] これより似ていなければ、または2番目の候補と差が無ければ、読めなかったことにする
const SURE = 0.62
const APART = 0.12

// TODO: [ASSUMPTION] よくあるシフトの名前。登録に無いのにスクショに出てきたとき、似た名前に当てはめないための比べる相手
const COMMON = '日 月 目 白 早 昼 夕 夜 明 休 公 有 研 日勤 夜勤 早番 遅番 早出 遅出 準夜 深夜 当直 明け 休み 公休 有休 年休 半日 半休 研修 出張 残業 居残り'.split(' ')
/** 数字を1つだけ変えた名前（「日2」なら「日1」「日3」など） */
const digits = (name: string) => [...name].flatMap((c, i) => (/\d/.test(c) ? [...'0123456789'].map((d) => name.slice(0, i) + d + name.slice(i + 1)) : []))

/** 名前を端末の書体で描いた見本 */
function samples(names: string[], weights: number[], families: string[]): Sample[] {
  const c = document.createElement('canvas')
  const g = c.getContext('2d', { willReadFrequently: true })!
  return names.flatMap((name) =>
    families.flatMap((f) =>
      weights.flatMap((weight): Sample[] => {
        const font = `${weight} ${SIZE}px ${f}`
        g.font = font
        c.width = Math.ceil(g.measureText(name).width) + 40
        c.height = SIZE * 2
        g.font = font
        g.fillStyle = '#fff'
        g.fillRect(0, 0, c.width, c.height)
        g.fillStyle = '#000'
        g.fillText(name, 20, SIZE * 1.4)
        const ink = inkOf(g.getImageData(0, 0, c.width, c.height), 0, 0, c.width, c.height, 0)
        if (!ink) return []
        const chars = [...name]
        const pos = (i: number) => Math.min(1, Math.max(0, (20 + g.measureText(chars.slice(0, i).join('')).width - ink.x) / ink.w))
        return [{ name, ink, cuts: chars.flatMap((ch, i): [number, number][] => (ch.trim() ? [[pos(i), pos(i + 1)]] : [])) }]
      }),
    ),
  )
}

/** 似ている順の名前。SURE - APART より低い点は判定を変えないので、計算を省く */
function best(ink: Ink, list: Sample[]) {
  const by = new Map<string, number>()
  for (const s of list) by.set(s.name, Math.max(by.get(s.name) ?? 0, likeness(ink, s, SURE - APART)))
  return [...by].map(([name, score]) => ({ name, score })).sort((a, b) => b.score - a.score)
}

async function pixels(file: Blob): Promise<ImageData> {
  const img = await createImageBitmap(file)
  const c = document.createElement('canvas')
  c.width = WIDTH
  c.height = Math.round((img.height * WIDTH) / img.width)
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.imageSmoothingQuality = 'high'
  g.drawImage(img, 0, 0, c.width, c.height)
  img.close()
  return g.getImageData(0, 0, c.width, c.height)
}

/** スクショを端末の中だけで読む。画像はどこにも送らない */
export async function readShot(file: Blob, list: { id: string; name: string }[], families = FAMILIES): Promise<Source & { scores: number[] }> {
  const p = await pixels(file)
  const marks = findMarks(p)
  const own = [...new Set(list.map((x) => x.name))]
  const known = new Set(own.map(plain))
  const draw = (list: string[]) => samples([...new Set(list)].filter((n) => !known.has(plain(n))), [500, 700], families)
  const names = samples(own, [500, 700], families)
  const common = draw(COMMON)
  /** 登録に無い、まぎらわしい名前。これに一番似ていたら読めなかったことにする。数が多いので、一番似た名前の分だけ作る */
  const near = new Map<string, Sample[]>()
  const decoys = (name: string) => {
    const list = near.get(name) ?? [...common, ...draw(digits(name))]
    near.set(name, list)
    return list
  }
  const chars = samples(MARKS, [400, 600], families)
  const scores: number[] = []
  const { first, cells } = place(
    marks.map((m) => {
      const [a, b] = best(m.ink, names)
      scores.push(a?.score ?? 0)
      const sure = a && a.score >= SURE && a.score - Math.max(b?.score ?? 0, best(m.ink, decoys(a.name))[0]?.score ?? 0) >= APART
      return { week: m.week, col: m.col, day: readDay(p, m, chars), read: sure ? findShift(a.name, list) : { id: null, raw: '' } }
    }),
  )
  const ym = marks.length ? readMonth(p, Math.min(...marks.map((m) => m.top)), chars) : null
  // 見出しと日付の並びが食い違うなら、見出しを読み違えている
  const wrong = ym !== null && first !== null && weekday(`${ym}-01`) !== first
  return { ym: wrong ? null : ym, first, cells, scores }
}
