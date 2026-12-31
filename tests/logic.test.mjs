import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addDays, isDate, monthGrid, today, weekday } from '../src/logic/date.ts'
import { editEvent, occurrences, removeEvent } from '../src/logic/repeat.ts'
import { addAssign, emptyDay, enterShift, initialShiftPresets, move, removeAssign, textOn } from '../src/logic/shift.ts'
import { alive, expired, trashed } from '../src/logic/trash.ts'
import { exportText, parseBackup } from '../src/logic/backup.ts'

const ev = (o = {}) => ({
  id: 'e', title: 't', startDate: '2027-01-04', endDate: '2027-01-04', allDay: true, startTime: '10:00', endTime: '11:00',
  color: '#039be5', location: '', memo: '', repeat: null, exDates: [], updatedAt: 0, deletedAt: null, ...o,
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
test('並び: 複数日 → 終日 → 時刻順', () => {
  const list = [ev({ id: 'c', allDay: false, startTime: '15:00' }), ev({ id: 'b', allDay: false, startTime: '09:00' }), ev({ id: 'a' }), ev({ id: 'z', endDate: '2027-01-05' })]
  assert.deepEqual(occurrences(list, '2027-01-04', '2027-01-04').map((o) => o.event.id), ['z', 'a', 'b', 'c'])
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
    shiftPresets: initialShiftPresets(), assignPresets: [],
    days: [addAssign(emptyDay('2027-01-01'), { name: '手', color: '#d50000' })], events: [ev({ repeat: rep('weekly') })],
  }
  assert.deepEqual(parseBackup(exportText(data)), data)
  assert.throws(() => parseBackup('x'), /読み取れません/)
  assert.throws(() => parseBackup('{"app":"other"}'), /このアプリ/)
  assert.throws(() => parseBackup(exportText({ ...data, events: [ev({ startDate: '2027-02-30' })] })), /壊れています/)
  assert.throws(() => parseBackup(exportText({ ...data, events: [ev({ id: '../x' })] })), /壊れています/)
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

test('予定の開始を動かすと、長さを保って終了も動く', async () => {
  const { newEvent, moveStart, problem } = await import('../src/logic/event.ts')
  const e = newEvent('2027-01-31', new Date(2027, 0, 31, 20, 30))
  assert.deepEqual([e.startTime, e.endTime], ['21:00', '22:00'])
  const m = moveStart(e, '2027-01-31', '23:30')
  assert.deepEqual([m.endDate, m.endTime], ['2027-02-01', '00:30'])
  assert.equal(problem(m), '')
  assert.notEqual(problem({ ...m, endDate: '2027-01-31' }), '')
})
