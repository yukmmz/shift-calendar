import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addDays, isDate, monthGrid, today, weekday } from '../src/logic/date.ts'
import { editEvent, occurrences, removeEvent } from '../src/logic/repeat.ts'
import { addAssign, emptyDay, enterShift, initialShiftPresets, move, removeAssign, textOn } from '../src/logic/shift.ts'
import { alive, expired, trashed } from '../src/logic/trash.ts'
import { colorList, eventColor, firstColor, holidayColor, holidayPreset, initialColorPresets, nextColor } from '../src/logic/color.ts'
import { readdirSync, readFileSync } from 'node:fs'
import { applyLocal, makeActions } from '../src/data/core.ts'
import { exportText, parseBackup } from '../src/logic/backup.ts'
import { changed, parseAnswer, placeIn, promptText } from '../src/logic/importShift.ts'
import { findMarks, likeness, place } from '../src/logic/shot.ts'

const ev = (o = {}) => ({
  id: 'e', title: 't', startDate: '2027-01-04', endDate: '2027-01-04',
  color: '#039be5', memo: '', repeat: null, exDates: [], updatedAt: 0, deletedAt: null, ...o,
})
const rep = (freq, o = {}) => ({ freq, interval: 1, weekdays: [], monthlyBy: 'date', until: null, count: null, ...o })
const starts = (e, from, to) => occurrences([e].flat(), from, to).map((o) => o.start)

test('日付: 月またぎ・うるう日・曜日・今日', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(weekday('2027-01-01'), 5)
  assert.equal(weekday('1969-12-31'), 3)
  assert.equal(today(new Date(2027, 0, 5, 0, 1)), '2027-01-05')
  assert.ok(!isDate('2027-02-30') && !isDate('2027-13-01') && isDate('2027-02-28'))
})
test('月カレンダーは日曜始まりで、週の倍数になる', () => {
  const g = monthGrid('2027-01')
  assert.deepEqual([g[0], g.at(-1), g.length], ['2026-12-27', '2027-02-06', 42])
  assert.equal(monthGrid('2026-02').length, 28)
})
test('シフトは次の日へ進み、月末は翌月1日へ。割り当ては進まず何個でも足せる', () => {
  const r = enterShift(emptyDay('2027-01-31'), 'a')
  assert.deepEqual([r.day.shiftIds, r.next], [['a'], '2027-02-01'])
  assert.deepEqual(enterShift(r.day, null).day.shiftIds, [])
  let d = { ...r.day, memo: 'm' }
  for (const name of ['手', '外', '手']) d = addAssign(d, { name, color: '#d50000' })
  assert.deepEqual(d.assigns.map((x) => x.name), ['手', '外', '手'])
  assert.deepEqual(removeAssign(d, 0).assigns.map((x) => x.name), ['外', '手'])
  assert.deepEqual([d.shiftIds, d.memo], [['a'], 'm'])
})
test('ボタンの並べ替えと文字色', () => {
  const p = initialShiftPresets()
  assert.equal(p.length, 10)
  const m = move(p, 0, 2)
  assert.deepEqual(m.slice(0, 3).map((x) => [x.name, x.order]), [['日2', 0], ['居残り', 1], ['日', 2]])
  assert.equal(move(p, 0, -1)[0].name, '日')
  assert.deepEqual([textOn('#d2d2d2'), textOn('#284bac')], ['#1f1f1f', '#ffffff'])
})
test('繰り返し: 毎日・隔日・毎週・隔週・複数の曜日', () => {
  assert.deepEqual(starts(ev({ repeat: rep('daily', { interval: 2 }) }), '2027-01-01', '2027-01-09'), ['2027-01-04', '2027-01-06', '2027-01-08'])
  assert.deepEqual(starts(ev({ repeat: rep('weekly') }), '2027-01-05', '2027-01-20'), ['2027-01-11', '2027-01-18'])
  // 月曜開始・隔週・日曜と水曜。週は日曜始まりで数える
  assert.deepEqual(starts(ev({ repeat: rep('weekly', { interval: 2, weekdays: [0, 3] }) }), '2027-01-01', '2027-01-31'),
    ['2027-01-04', '2027-01-06', '2027-01-17', '2027-01-20', '2027-01-31'])
})
test('繰り返し: 毎月31日は無い月を飛ばす・第n曜日・毎年のうるう日', () => {
  assert.deepEqual(starts(ev({ startDate: '2027-01-31', endDate: '2027-01-31', repeat: rep('monthly') }), '2027-01-01', '2027-05-31'),
    ['2027-01-31', '2027-03-31', '2027-05-31'])
  assert.deepEqual(starts(ev({ startDate: '2027-01-12', endDate: '2027-01-12', repeat: rep('monthly', { monthlyBy: 'weekday' }) }), '2027-01-01', '2027-03-31'),
    ['2027-01-12', '2027-02-09', '2027-03-09'])
  assert.deepEqual(starts(ev({ startDate: '2028-02-29', endDate: '2028-02-29', repeat: rep('yearly') }), '2028-01-01', '2032-12-31'),
    ['2028-02-29', '2032-02-29'])
})
test('繰り返しの終わり: 日付と回数', () => {
  assert.deepEqual(starts(ev({ repeat: rep('daily', { until: '2027-01-06' }) }), '2027-01-01', '2027-02-01').length, 3)
  const c = ev({ repeat: rep('daily', { count: 5 }), exDates: ['2027-01-05'] })
  assert.deepEqual(starts(c, '2027-01-07', '2027-02-01'), ['2027-01-07', '2027-01-08'])
  assert.equal(starts(c, '2027-01-01', '2027-02-01').length, 4)
})
test('複数日の予定は、前の月から続いていても出る。ゴミ箱の予定は出ない', () => {
  const e = ev({ startDate: '2026-12-30', endDate: '2027-01-02' })
  assert.deepEqual(starts(e, '2027-01-01', '2027-01-31'), ['2026-12-30'])
  assert.deepEqual(starts(e, '2027-01-03', '2027-01-31'), [])
  assert.deepEqual(starts({ ...e, deletedAt: 1 }, '2027-01-01', '2027-01-31'), [])
})
test('並び: 複数日 → 1日だけ', () => {
  const list = [ev({ id: 'b', title: 'u' }), ev({ id: 'a' }), ev({ id: 'z', endDate: '2027-01-05' })]
  assert.deepEqual(occurrences(list, '2027-01-04', '2027-01-04').map((o) => o.event.id), ['z', 'a', 'b'])
})
test('削除: この日だけ・これ以降・すべて', () => {
  const e = ev({ repeat: rep('weekly') })
  const all = (c) => starts(c.save, '2027-01-01', '2027-01-31')
  assert.deepEqual(all(removeEvent(e, '2027-01-11', 'one')), ['2027-01-04', '2027-01-18', '2027-01-25'])
  assert.deepEqual(all(removeEvent(e, '2027-01-18', 'following')), ['2027-01-04', '2027-01-11'])
  assert.deepEqual(removeEvent(e, '2027-01-04', 'following').trash, [e])
  assert.deepEqual(removeEvent(e, '2027-01-18', 'all').trash, [e])
})
test('変更: この日だけ・これ以降・すべて', () => {
  const e = ev({ repeat: rep('weekly', { weekdays: [1] }), exDates: ['2027-01-25'] })
  const moved = { ...e, title: 'new', startDate: '2027-01-12', endDate: '2027-01-12' } // 1/11(月) の回を火曜へ
  const run = (scope) => {
    const c = editEvent(e, moved, '2027-01-11', scope, 'n')
    return occurrences(c.save, '2027-01-01', '2027-02-03').map((o) => `${o.start.slice(5)} ${o.event.title}`).sort()
  }
  assert.deepEqual(run('one'), ['01-04 t', '01-12 new', '01-18 t', '02-01 t'])
  assert.deepEqual(run('following'), ['01-04 t', '01-12 new', '01-19 new', '02-02 new'])
  assert.deepEqual(run('all'), ['01-05 new', '01-12 new', '01-19 new', '02-02 new'])
})
test('これ以降の変更で、回数の合計は変わらない', () => {
  const e = ev({ repeat: rep('daily', { count: 5 }) })
  const c = editEvent(e, { ...e, title: 'new', startDate: '2027-01-06', endDate: '2027-01-06' }, '2027-01-06', 'following', 'n')
  assert.deepEqual(occurrences(c.save, '2027-01-01', '2027-02-01').map((o) => o.event.title).sort(), ['new', 'new', 'new', 't', 't'])
})
test('ゴミ箱: 30日で期限切れ', () => {
  const D = 86_400_000
  const l = [ev({ id: 'a' }), ev({ id: 'b', deletedAt: 1 * D }), ev({ id: 'c', deletedAt: 2 * D })]
  assert.deepEqual(alive(l).map((x) => x.id), ['a'])
  assert.deepEqual(trashed(l).map((x) => x.id), ['c', 'b'])
  assert.deepEqual(expired(l, 31 * D).map((x) => x.id), ['b'])
})
test('書き出しと読み込み', () => {
  const data = {
    shiftPresets: initialShiftPresets(), assignPresets: [], colorPresets: initialColorPresets(),
    days: [addAssign(emptyDay('2027-01-01'), { name: '手', color: '#d50000' })], events: [ev({ repeat: rep('weekly') })],
  }
  const now = new Date(2027, 0, 5)
  assert.deepEqual(parseBackup(exportText(data, now)), { data, at: now.getTime(), broken: [] })
  assert.throws(() => parseBackup('x'), /読み取れません/)
  assert.throws(() => parseBackup('{"app":"other"}'), /このアプリ/)
  assert.throws(() => parseBackup(exportText({ ...data, events: null })), /壊れています/)
  const some = parseBackup(exportText({ ...data, events: [ev({ startDate: '2027-02-30' }), ev({ id: '../x' }), null, ev({ id: 'ok' })] }))
  assert.deepEqual(some.data.events.map((e) => e.id), ['ok'])
  assert.deepEqual(some.broken, ['events/e', 'events/../x', 'events/'])
})

const files = readdirSync(new URL('./fixtures/', import.meta.url)).filter((f) => f.startsWith('backup-'))
const open = () => {
  const data = { shiftPresets: initialShiftPresets(), assignPresets: [], colorPresets: initialColorPresets(), days: [], events: [] }
  return { data, store: makeActions(data, (ops) => applyLocal(data, ops)) }
}

for (const f of files) {
  test(`前の版のバックアップを復元できる: ${f}`, () => {
    const text = readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8')
    const raw = JSON.parse(text).data
    const b = parseBackup(text)
    assert.deepEqual(b.broken, [])
    const { data, store } = open()
    store.save('events', ev({ id: 'junk' }))
    store.replace(b)
    for (const k of Object.keys(raw)) {
      assert.ok(raw[k].length, k)
      assert.deepEqual(raw[k].map((x) => data[k].find((y) => y.id === x.id)), raw[k])
    }
    assert.deepEqual(alive(data.events).map((e) => e.id), alive(raw.events).map((e) => e.id))
    assert.ok(alive(data.colorPresets).length > 0)
  })
}

test('復元: 戻すと足すの違い', () => {
  const { data, store } = open()
  store.save('events', ev({ id: 'a' }))
  store.day('2027-01-01', (d) => ({ ...d, memo: '前' }))
  const b = parseBackup(exportText(data))
  const mess = () => {
    store.save('events', ev({ id: 'a', title: '崩れた' }), ev({ id: 'b' }))
    store.day('2027-01-01', (d) => ({ ...d, memo: '崩れた' }))
    store.day('2027-01-02', (d) => ({ ...d, memo: '後' }))
    store.save('assignPresets', { ...initialColorPresets()[0], id: 'p', name: '手' })
  }
  mess()
  store.merge(b)
  assert.deepEqual(alive(data.events).map((e) => [e.id, e.title]).sort(), [['a', 't'], ['b', 't']])
  assert.deepEqual(data.days.map((d) => d.memo).sort(), ['前', '後'].sort())
  mess()
  store.replace(b)
  assert.deepEqual(alive(data.events).map((e) => [e.id, e.title]), [['a', 't']])
  assert.deepEqual(trashed(data.events).map((e) => e.id), ['b'])
  assert.deepEqual(data.days.map((d) => d.memo), ['前'])
  assert.deepEqual(alive(data.assignPresets), [])
  assert.equal(alive(data.colorPresets).length, 5)
  // 壊れて飛ばした記録は、今あるものを残す
  store.save('events', ev({ id: 'c' }))
  store.replace({ ...b, broken: ['events/c'] })
  assert.deepEqual(alive(data.events).map((e) => e.id).sort(), ['a', 'c'])
})

test('祝日: 2027年は内閣府の一覧と同じ', async () => {
  const { holidays } = await import('../src/logic/holiday.ts')
  const got = holidays('2027-01-01', '2027-12-31').map((h) => `${h.date.slice(5)} ${h.name}`)
  assert.deepEqual(got, [
    '01-01 元日', '01-11 成人の日', '02-11 建国記念の日', '02-23 天皇誕生日', '03-21 春分の日', '03-22 振替休日',
    '04-29 昭和の日', '05-03 憲法記念日', '05-04 みどりの日', '05-05 こどもの日', '07-19 海の日', '08-11 山の日',
    '09-20 敬老の日', '09-23 秋分の日', '10-11 スポーツの日', '11-03 文化の日', '11-23 勤労感謝の日',
  ])
})

test('祝日: 連休明けの振替休日と、挟まれた国民の休日', async () => {
  const { holiday } = await import('../src/logic/holiday.ts')
  assert.equal(holiday('2026-05-06'), '振替休日')
  assert.equal(holiday('2026-09-22'), '国民の休日')
})

test('週の帯: 複数日は同じ段で続き、入らない日は +n になる', async () => {
  const { layoutWeek } = await import('../src/logic/layout.ts')
  const bar = (key, start, end = start) => ({ key, title: key, color: '#000000', start, end })
  const bars = [bar('旅行', '2027-01-05', '2027-01-12'), bar('a', '2027-01-06'), bar('b', '2027-01-06'), bar('c', '2027-01-07')]
  const two = layoutWeek(bars, '2027-01-03', 2)
  assert.deepEqual(two.shown.map((p) => [p.key, p.col, p.span, p.lane]), [['旅行', 2, 5, 0], ['c', 4, 1, 1]])
  assert.deepEqual(two.more, [0, 0, 0, 2, 0, 0, 0])
  assert.deepEqual(layoutWeek(bars, '2027-01-03', 3).more, [0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(layoutWeek(bars, '2027-01-10', 2).shown.map((p) => [p.col, p.span]), [[0, 3]])
})

test('予定の開始日を動かすと、日数を保って終了日も動く', async () => {
  const { newEvent, moveStart, problem } = await import('../src/logic/event.ts')
  const e = { ...newEvent('2027-01-30', { color: '#d50000' }), endDate: '2027-01-31' }
  const m = moveStart(e, '2027-01-31')
  assert.deepEqual([m.startDate, m.endDate], ['2027-01-31', '2027-02-01'])
  assert.equal(problem(m), '')
  assert.notEqual(problem({ ...m, endDate: '2027-01-30' }), '')
})

test('予定の色: 変えると前の予定も変わり、消してもそのまま残る', () => {
  const list = initialColorPresets()
  const e = { colorId: 'initial-3', color: list[3].color }
  const edited = list.map((p) => (p.id === 'initial-3' ? { ...p, color: '#8e24aa', name: '仕事' } : p))
  assert.deepEqual(eventColor(e, edited), { color: '#8e24aa', name: '仕事' })
  const removed = edited.map((p) => (p.id === 'initial-3' ? { ...p, deletedAt: 1 } : p))
  assert.deepEqual(eventColor(e, removed), { color: '#8e24aa', name: '仕事' })
  assert.equal(firstColor(list).colorId, 'initial-0')
  assert.equal(firstColor(list.map((p) => (p.id === 'initial-0' ? { ...p, order: 9 } : p))).colorId, 'initial-1')
  assert.deepEqual(eventColor({ color: '#616161' }, list), { color: '#616161', name: '' })
  assert.equal(nextColor(list), '#8e24aa')
})

test('祝日の色は予定の色の一覧に混ざらない', () => {
  const list = [holidayPreset('#123456'), ...initialColorPresets()]
  assert.equal(holidayColor(list), '#123456')
  assert.equal(holidayColor(initialColorPresets()), '#0b8043')
  assert.equal(colorList(list).length, 5)
  assert.equal(firstColor(list).colorId, 'initial-0')
})

test('全データの削除: 最初のボタンと色だけになる', () => {
  const { data, store } = open()
  store.save('events', ev({ id: 'a' }), ev({ id: 'b', deletedAt: 1 }))
  store.save('assignPresets', { ...initialColorPresets()[0], id: 'p', name: '手' })
  store.save('colorPresets', holidayPreset('#123456'))
  store.patch('colorPresets', 'initial-0', { name: '仕事' })
  store.day('2027-01-01', (d) => ({ ...d, memo: 'x' }))
  store.wipe()
  assert.deepEqual(data, open().data)
})

test('更新履歴の先頭は今の版で、新しい順', async () => {
  const { CHANGELOG } = await import('../src/logic/changelog.ts')
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(CHANGELOG[0].version, version)
  const n = CHANGELOG.map((r) => r.version.split('.').reduce((a, x) => a * 1000 + Number(x), 0))
  assert.deepEqual(n, n.toSorted((a, b) => b - a))
})

const SHIFTS = [{ id: 'a', name: '日' }, { id: 'b', name: '日2' }, { id: 'c', name: '準夜' }]
test('まとめて入れる: 外部 AI の答えを読む', () => {
  const s = parseAnswer('はい。\n```json\n{"month":"2026-12","shifts":{"2026-12-01":"準夜","2026-12-02":"日２ ","2026-12-03":"？","2026-12-04":"夜勤","2026-12-05":"","2027-01-01":"日",}}\n```\n以上です', SHIFTS)
  assert.equal(s.ym, '2026-12')
  assert.deepEqual([...s.days].map(([d, r]) => [d, r.id]), [[1, 'c'], [2, 'b'], [3, null], [4, null]])
  assert.equal(s.days.get(4).raw, '夜勤')
  assert.equal(parseAnswer('{“month”:“2026/2”,“shifts”:{“1”:“日”}}', SHIFTS).ym, '2026-02')
  for (const t of ['', '読めません', '{"month":"2026-12"}', '{"shifts":{}}', '{"shifts":null}', '{"month":"2026-12","shifts":["日","日2"]}', '[1]']) assert.throws(() => parseAnswer(t, SHIFTS))
  assert.ok(promptText(['日', '準夜']).includes('- 準夜'))
})
test('まとめて入れる: 月に当てはめ、変わる日だけを保存する', () => {
  const s = parseAnswer('{"month":"2026-12","shifts":{"1":"日","2":"日","3":"？","31":"日2"}}', SHIFTS)
  assert.equal(placeIn(s, '2026-11').lost, 1)
  const { reads, lost } = placeIn(s, '2026-12')
  assert.deepEqual([[...reads.keys()], lost], [['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-31'], 0])
  const days = [{ ...emptyDay('2026-12-01'), shiftIds: ['a'] }, { ...emptyDay('2026-12-02'), shiftIds: ['c'], assigns: [{ name: '手', color: '#000000' }], memo: 'm' }, { ...emptyDay('2026-12-03'), shiftIds: ['c'] }]
  const out = changed(reads, days)
  assert.deepEqual(out.map((d) => [d.id, d.shiftIds[0]]), [['2026-12-02', 'a'], ['2026-12-31', 'b']])
  assert.deepEqual([out[0].memo, out[0].assigns.length], ['m', 1])
})
test('まとめて入れる: 日付の数字から何週目かを決める', () => {
  // 2026年12月は火曜始まり。最初の2週に帯が無く、1つは数字を読み違えている
  const marks = [[0, 0, 13], [0, 3, 16], [1, 1, 21], [1, 2, 7], [1, 4, null]].map(([week, col, day]) => ({ week, col, day }))
  const r = place(marks)
  assert.deepEqual([r.first, r.cells.map((c) => c.week)], [2, [2, 2, 3, 3, 3]])
  // 1週おきにしか帯が無い
  assert.deepEqual(place([[0, 2, 1], [1, 2, 15], [2, 2, 29]].map(([week, col, day]) => ({ week, col, day }))).cells.map((c) => c.week), [0, 2, 4])
  assert.equal(place([{ week: 0, col: 0, day: null }]).first, null)
  const cells = r.cells.map((c) => ({ ...c, read: { id: 'a', raw: '' } }))
  assert.deepEqual([...placeIn({ ym: null, cells, first: 2 }, '2026-12').reads.keys()], ['2026-12-13', '2026-12-16', '2026-12-21', '2026-12-22', '2026-12-24'])
  assert.equal(placeIn({ ym: null, cells, first: 2 }, '2026-11').fits, false)
})
test('まとめて入れる: 画素から帯を見つけ、文字の形で比べる', () => {
  const W = 700
  const H = 900
  const data = new Uint8ClampedArray(W * H * 4).fill(255)
  const box = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set(c, (y * W + x) * 4) }
  const put = (week, col, letter) => {
    const x = col * 100
    const y = 200 + week * 200
    box(x + 2, y, x + 98, y + 28, [40, 80, 170])
    box(x + 40, y + 5, x + 45, y + 23, [255, 255, 255])
    if (letter === 'L') box(x + 40, y + 19, x + 58, y + 23, [255, 255, 255])
    else box(x + 40, y + 5, x + 58, y + 9, [255, 255, 255])
  }
  put(0, 2, 'L'); put(0, 6, 'F'); put(1, 0, 'F'); put(2, 3, 'L')
  const m = findMarks({ width: W, height: H, data })
  assert.deepEqual(m.map((k) => [k.week, k.col]).sort(), [[0, 2], [0, 6], [1, 0], [2, 3]])
  const at = (w, c) => m.find((k) => k.week === w && k.col === c).ink
  const like = { name: 'L', ink: at(0, 2), cuts: [[0, 1]] }
  assert.ok(likeness(at(2, 3), like) > 0.95 && likeness(at(0, 6), like) < 0.6)
  assert.deepEqual(findMarks({ width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }), [])
})

test('繰り返しの回: 始まりから離れた範囲でも、飛ばす月・第n曜日・回数が正しい', () => {
  const at = (startDate, repeat, from, to) =>
    occurrences([ev({ startDate, endDate: startDate, repeat: { freq: 'monthly', interval: 1, weekdays: [], monthlyBy: 'date', until: null, count: null, ...repeat } })], from, to).map((o) => o.start)
  assert.deepEqual(at('2026-10-31', {}, '2027-01-01', '2027-05-31'), ['2027-01-31', '2027-03-31', '2027-05-31'])
  assert.deepEqual(at('2026-09-29', { monthlyBy: 'weekday' }, '2027-02-01', '2027-04-30'), ['2027-03-30'])
  assert.deepEqual(at('2024-02-29', { freq: 'yearly' }, '2025-01-01', '2030-12-31'), ['2028-02-29'])
  assert.deepEqual(at('2026-11-04', { freq: 'weekly', interval: 2, weekdays: [5, 1] }, '2027-01-01', '2027-01-31'), ['2027-01-01', '2027-01-11', '2027-01-15', '2027-01-25', '2027-01-29'])
  assert.deepEqual(at('2026-12-30', { freq: 'daily', interval: 3, count: 3 }, '2027-01-01', '2027-01-31'), ['2027-01-02', '2027-01-05'])
})
test('最初の回を除いた予定の繰り返しをやめても、見えなくならない', () => {
  const e = ev({ startDate: '2027-01-04', endDate: '2027-01-04', exDates: ['2027-01-04'], repeat: { freq: 'weekly', interval: 1, weekdays: [], monthlyBy: 'date', until: null, count: null } })
  const c = editEvent(e, { ...e, startDate: '2027-01-11', endDate: '2027-01-11', repeat: null }, '2027-01-11', 'all', 'n')
  assert.deepEqual(occurrences(c.save, '2027-01-01', '2027-01-31').map((o) => o.start), ['2027-01-04'])
})
