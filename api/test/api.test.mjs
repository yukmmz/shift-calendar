// API のテスト。Firestore Emulator に対して本物のコードを動かす。npm run test:api で動かす（Java が必要）
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore'
import worker from '../src/index.ts'
import { base64url } from '../src/bytes.ts'

const PROJECT = 'demo-shift-calendar'
const ORIGIN = 'https://shift-calendar-tap.web.app'
const HOST = 'https://api.test'
const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }
const logs = []
let rules, pair, limited, beforeCommit

// Google への通信だけを偽物にする。Firestore は Emulator が答える
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const u = String(url)
  if (u === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'owner', expires_in: 3600 })
  if (u.startsWith('https://www.googleapis.com/')) return Response.json({ keys: [{ ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' }] })
  if (u.endsWith(':commit') && u.includes(PROJECT) && beforeCommit) {
    const f = beforeCommit
    beforeCommit = undefined
    await f()
  }
  return realFetch(url, init)
}
for (const k of ['log', 'error']) console[k] = (...a) => logs.push(a.join(' '))

let env
const waits = []
const call = async (path, { method = 'GET', token, body, headers = {}, host = HOST } = {}) => {
  const req = new Request(host + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
  const res = await worker.fetch(req, env, { waitUntil: (p) => waits.push(p) })
  await Promise.all(waits.splice(0))
  return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json() }
}
const idToken = async (uid, over = {}, key = pair.privateKey) => {
  const now = Math.floor(Date.now() / 1000)
  const part = (o) => base64url(new TextEncoder().encode(JSON.stringify(o)))
  const text = `${part({ alg: 'RS256', kid: 'k1' })}.${part({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: uid, iat: now, auth_time: now, exp: now + 3600, ...over })}`
  return `${text}.${base64url(new Uint8Array(await crypto.subtle.sign(rsa.name, key, new TextEncoder().encode(text))))}`
}
const issue = async (uid, write = true, all) =>
  (await call('/app/tokens', { method: 'POST', token: await idToken(uid), headers: { Origin: ORIGIN }, body: { name: 'Muse用', write, all } })).body
/** アプリの画面と同じ道（本人としてログインした SDK）での読み書き */
const appDay = (uid, date) => doc(rules.authenticatedContext(uid).firestore(), `users/${uid}/days/${date}`)
const appSave = (uid, date, part) => setDoc(appDay(uid, date), { id: date, shiftIds: [], assigns: [], memo: '', updatedAt: Date.now(), deletedAt: null, ...part })
const appRead = async (uid, date) => (await getDoc(appDay(uid, date))).data()
const preset = (id, name, order, part = {}) => ({ id, name, color: '#4a90d9', start: '', end: '', hidden: false, order, updatedAt: 0, deletedAt: null, ...part })

let token
before(async () => {
  pair = await crypto.subtle.generateKey(rsa, true, ['sign', 'verify'])
  const pem = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64')
  env = {
    PROJECT_ID: PROJECT,
    APP_ORIGINS: ORIGIN,
    SERVICE_ACCOUNT: JSON.stringify({ client_email: 'x@y', private_key: `-----BEGIN PRIVATE KEY-----\n${pem}\n-----END PRIVATE KEY-----\n` }),
    FIRESTORE_URL: 'http://127.0.0.1:8080',
    TOKEN_KEY: 'test-key',
    TOKEN_LIMIT: { limit: async () => ({ success: !limited }) },
    IP_LIMIT: { limit: async () => ({ success: true }) },
  }
  rules = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync('firestore.rules', 'utf8') } })
})
after(() => rules.cleanup())
beforeEach(async () => {
  limited = false
  await rules.clearFirestore()
  for (const uid of ['alice', 'bob']) {
    const db = rules.authenticatedContext(uid).firestore()
    for (const p of [
      preset('day', '日勤', 0, { start: '09:00', end: '17:00' }),
      preset('night', '夜勤', 1, { start: '17:00', end: '09:00' }),
      preset('off', '休み', 2),
      preset('hidden', '旧', 3, { hidden: true }),
      preset('gone', '消した', 4, { deletedAt: 1 }),
    ])
      await setDoc(doc(db, `users/${uid}/shiftPresets/${p.id}`), p)
  }
  token = (await issue('alice')).token
})
const put = (date, body, t = token) => call(`/api/v1/shifts/${date}`, { method: 'PUT', token: t, body })
const range = (from, to, t = token) => call(`/api/v1/shifts?from=${from}&to=${to}`, { token: t })
const batch = (items, headers) => call('/api/v1/shifts/batch', { method: 'PUT', token, body: { items }, headers })
const code = (r) => [r.status, r.body.error?.code]

test('1. トークンなし・でたらめ・URL のトークンは 401', async () => {
  for (const t of [undefined, 'abc', `stc_live_${'a'.repeat(54)}`, token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')]) {
    const r = await range('2027-01-01', '2027-01-31', t ?? null)
    assert.deepEqual(code(r), [401, 'unauthorized'])
  }
  assert.equal((await call(`/api/v1/me?token=${token}`)).status, 401)
  assert.equal((await call('/api/v1/me', { token: await idToken('alice') })).status, 401, 'Google ログインの証明では API を使えない')
})
test('2. 失効したトークンはすぐ 401。一覧からも消え、他人は失効できない', async () => {
  const { item } = await issue('alice')
  const list = async () => (await call('/app/tokens', { token: await idToken('alice') })).body.tokens
  assert.equal((await list()).length, 2)
  await call(`/app/tokens/${item.id}`, { method: 'DELETE', token: await idToken('bob') })
  assert.equal((await list()).length, 2)
  const t = await issue('alice')
  assert.equal((await call('/api/v1/me', { token: t.token })).status, 200)
  await call(`/app/tokens/${t.item.id}`, { method: 'DELETE', token: await idToken('alice') })
  assert.equal((await call('/api/v1/me', { token: t.token })).status, 401)
  assert.equal((await list()).length, 2)
})
test('3. 読み取り専用のトークンでは変更できない', async () => {
  const { token: t } = await issue('alice', false)
  assert.deepEqual(code(await put('2027-01-10', { shiftTypeId: 'day' }, t)), [403, 'forbidden'])
  assert.equal((await call('/api/v1/shifts/2027-01-10', { method: 'DELETE', token: t })).status, 403)
  assert.equal((await call('/api/v1/shifts/batch', { method: 'PUT', token: t, body: { items: [{ date: '2027-01-10', shiftTypeId: 'day' }] } })).status, 403)
  assert.equal((await range('2027-01-01', '2027-01-31', t)).status, 200)
  assert.deepEqual((await call('/api/v1/me', { token: t })).body.user, { id: 'alice', timezone: 'Asia/Tokyo', scopes: ['shifts:read'] })
})
test('4. 両端の日を含み、日付順。未登録の日とメモだけの日は出ない', async () => {
  for (const d of ['2027-01-31', '2027-01-01', '2026-12-31', '2027-02-01']) await appSave('alice', d, { shiftIds: ['day'] })
  await appSave('alice', '2027-01-15', { memo: 'メモだけ' })
  const r = await range('2027-01-01', '2027-01-31')
  assert.deepEqual(r.body.shifts.map((s) => s.date), ['2027-01-01', '2027-01-31'])
})
test('5. 同じ PUT を2回送っても同じ結果で、version も変わらない', async () => {
  const a = await put('2027-01-10', { shiftTypeId: 'day', note: 'x' })
  const b = await put('2027-01-10', { shiftTypeId: 'day', note: 'x' })
  assert.equal(a.status, 200)
  assert.deepEqual(a.body, b.body)
  assert.deepEqual((await range('2027-01-01', '2027-01-31')).body.shifts, [a.body])
})
test('6. 削除は冪等で、メモと割り当ては残す', async () => {
  const del = () => call('/api/v1/shifts/2027-01-10', { method: 'DELETE', token })
  assert.deepEqual((await del()).body, { date: '2027-01-10', deleted: false })
  await appSave('alice', '2027-01-10', { shiftIds: ['day'], memo: 'm', assigns: [{ name: 'A', color: '#000000' }] })
  assert.deepEqual((await del()).body, { date: '2027-01-10', deleted: true })
  assert.deepEqual((await del()).body, { date: '2027-01-10', deleted: false })
  const d = await appRead('alice', '2027-01-10')
  assert.deepEqual([d.shiftIds, d.memo, d.assigns], [[], 'm', [{ name: 'A', color: '#000000' }]])
})
test('7. 存在しない日付・逆の期間・長すぎる期間は 422', async () => {
  for (const r of [
    await put('2027-02-30', { shiftTypeId: 'day' }),
    await call('/api/v1/shifts/2027-02-30', { method: 'DELETE', token }),
    await range('2027-02-30', '2027-03-01'),
    await range('2027-02-02', '2027-02-01'),
    await range('2027-01-01', '2028-01-02'),
    await call('/api/v1/shifts', { token }),
    await put('2027-02-01', '{bad'),
    await put('2027-02-01', []),
    await put('2027-02-01', { shiftTypeId: 'day', note: 5 }),
    await put('2027-02-01', { shiftTypeId: 'day', expectedVersion: '3' }),
  ])
    assert.deepEqual(code(r), [422, 'validation_error'])
  assert.equal((await range('2027-01-01', '2028-01-01')).status, 200)
})
test('8. 使えない種別は 422', async () => {
  for (const id of ['nope', 'hidden', 'gone']) assert.deepEqual(code(await put('2027-01-10', { shiftTypeId: id })), [422, 'shift_type_not_found'])
  assert.deepEqual(code(await put('2027-01-10', {})), [422, 'validation_error'])
})
test('9. 一括は1件でも不正なら何も保存しない', async () => {
  const good = { date: '2027-02-01', shiftTypeId: 'day' }
  const r = await batch([good, { date: '2027-02-30', shiftTypeId: 'day' }, { date: '2027-02-03', shiftTypeId: 'nope' }])
  assert.deepEqual(code(r), [422, 'validation_error'])
  assert.deepEqual(r.body.error.details.items.map((x) => [x.index, x.code]), [[1, 'validation_error'], [2, 'shift_type_not_found']])
  assert.equal((await batch([good, good])).status, 422)
  assert.equal((await batch([])).status, 422)
  assert.equal((await batch([null])).status, 422)
  assert.deepEqual(code(await batch([good, { date: '2027-02-02', shiftTypeId: 'off', expectedVersion: 9 }])), [409, 'conflict'])
  assert.equal(await appRead('alice', '2027-02-01'), undefined)
  const days = Array.from({ length: 62 }, (_, i) => ({ date: new Date(Date.UTC(2027, 1, 1 + i)).toISOString().slice(0, 10), shiftTypeId: 'day' }))
  assert.equal((await batch(days)).body.shifts.length, 62)
  assert.equal((await batch([...days, { date: '2027-12-01', shiftTypeId: 'day' }])).status, 422)
})
test('10. 他人のデータには届かない。userId を送っても無視する', async () => {
  const bob = (await issue('bob')).token
  await appSave('alice', '2027-01-10', { shiftIds: ['day'], memo: '秘密' })
  assert.deepEqual((await call('/api/v1/shifts?from=2027-01-01&to=2027-01-31&userId=alice', { token: bob })).body.shifts, [])
  await put('2027-01-10', { shiftTypeId: 'night', userId: 'alice' }, bob)
  assert.deepEqual((await appRead('alice', '2027-01-10')).shiftIds, ['day'])
  assert.deepEqual((await appRead('bob', '2027-01-10')).shiftIds, ['night'])
  for (const p of ['/api/v1/shifts/..%2F..%2Falice%2Fdays%2F2027-01-10', '/api/v1/shifts/%E0']) assert.ok((await call(p, { method: 'PUT', token: bob, body: { shiftTypeId: 'day' } })).status >= 404)
})
test('11. 夜勤の date は始まった日、終わりは翌日。時刻の無い種別は null', async () => {
  const s = (await put('2027-01-31', { shiftTypeId: 'night' })).body
  assert.deepEqual([s.date, s.startAt, s.endAt], ['2027-01-31', '2027-01-31T17:00:00+09:00', '2027-02-01T09:00:00+09:00'])
  const off = (await put('2027-01-30', { shiftTypeId: 'off' })).body
  assert.deepEqual([off.label, off.startAt, off.endAt], ['休み', null, null])
  assert.match(s.updatedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+09:00$/)
})
test('12. API とアプリの変更が、互いにすぐ見える', async () => {
  await put('2027-01-10', { shiftTypeId: 'night', note: 'API から' })
  const d = await appRead('alice', '2027-01-10')
  assert.deepEqual({ ...d, updatedAt: 0 }, { id: '2027-01-10', shiftIds: ['night'], assigns: [], memo: 'API から', updatedAt: 0, deletedAt: null })
  assert.ok(Number.isInteger(d.updatedAt) && Math.abs(d.updatedAt - Date.now()) < 60_000)
  await appSave('alice', '2027-01-10', { shiftIds: ['off'], memo: 'アプリから', assigns: [{ name: 'A', color: '#000000' }] })
  const s = (await range('2027-01-10', '2027-01-10')).body.shifts[0]
  assert.deepEqual([s.shiftTypeId, s.note], ['off', 'アプリから'])
  await put('2027-01-10', { shiftTypeId: 'day' })
  const e = await appRead('alice', '2027-01-10')
  assert.deepEqual([e.memo, e.assigns.length], ['アプリから', 1], 'note を省くとメモも割り当ても残る')
  for (const note of [null, '']) {
    await put('2027-01-10', { shiftTypeId: 'day', note: 'x' })
    assert.equal((await put('2027-01-10', { shiftTypeId: 'day', note })).body.note, '')
  }
})
test('13. ログと保存場所にトークンの全文もメモも出ない', async () => {
  await put('2027-01-10', { shiftTypeId: 'day', note: 'ひみつのメモ' })
  await put('2027-02-30', { shiftTypeId: 'day' })
  assert.ok(logs.some((l) => l.includes('"dates":["2027-01-10"]') && l.includes('"status":200')))
  const text = logs.join('\n')
  for (const x of [token, 'stc_live', 'Bearer', 'ひみつ']) assert.ok(!text.includes(x), x)
  await rules.withSecurityRulesDisabled(async (c) => {
    const all = (await getDocs(collection(c.firestore(), 'apiTokens'))).docs
    assert.equal(all.length, 1)
    assert.ok(!JSON.stringify([all[0].id, all[0].data()]).includes(token.slice(9, 40)))
    assert.equal(all[0].data().last4, token.slice(-4))
    assert.ok(all[0].data().lastUsedAt > 0)
    const u = (await getDoc(doc(c.firestore(), 'apiUsage/alice'))).data()
    assert.ok(u.reads > 5 && u.writes >= 4 && u.day.length === 10)
  })
})
test('version が違えば 409 と今のシフト。アプリの変更でも version が変わる', async () => {
  const a = (await put('2027-01-10', { shiftTypeId: 'day', expectedVersion: 0 })).body
  assert.equal((await put('2027-01-10', { shiftTypeId: 'night', expectedVersion: a.version })).status, 200)
  await appSave('alice', '2027-01-10', { shiftIds: ['off'] })
  const now = (await range('2027-01-10', '2027-01-10')).body.shifts[0]
  assert.ok(now.version > a.version)
  for (const expectedVersion of [a.version, 0, null]) {
    const r = await put('2027-01-10', { shiftTypeId: 'night', expectedVersion })
    assert.deepEqual(code(r), [409, 'conflict'])
    assert.deepEqual(r.body.error.details.current, now)
  }
})
test('保存の直前にアプリが変更しても、その変更を消さない', async () => {
  const a = (await put('2027-01-10', { shiftTypeId: 'day' })).body
  beforeCommit = () => appSave('alice', '2027-01-10', { shiftIds: ['off'], memo: '割り込み' })
  assert.equal((await put('2027-01-10', { shiftTypeId: 'night', expectedVersion: a.version })).status, 409)
  beforeCommit = () => appSave('alice', '2027-01-10', { shiftIds: ['off'], memo: '割り込み2' })
  assert.equal((await put('2027-01-10', { shiftTypeId: 'night' })).body.note, '割り込み2')
})
test('Idempotency-Key の再送は、前と同じ結果を返し、後の変更を上書きしない', async () => {
  const items = [{ date: '2027-02-01', shiftTypeId: 'day' }, { date: '2027-02-02', shiftTypeId: 'off', note: 'n' }]
  await put('2027-02-01', { shiftTypeId: 'day' })
  const a = await batch(items, { 'Idempotency-Key': 'k' })
  assert.equal(a.status, 200)
  assert.deepEqual(a.body.shifts, (await range('2027-02-01', '2027-02-02')).body.shifts)
  await appSave('alice', '2027-02-02', { shiftIds: ['night'] })
  const b = await batch(items, { 'Idempotency-Key': 'k' })
  assert.deepEqual(b.body, a.body)
  assert.deepEqual((await appRead('alice', '2027-02-02')).shiftIds, ['night'])
  assert.equal((await batch(items.slice(1), { 'Idempotency-Key': 'k' })).status, 409)
})
test('期限の切れた控えだけを消す', async () => {
  await batch([{ date: '2027-02-01', shiftTypeId: 'day' }], { 'Idempotency-Key': 'k' })
  const count = async () => {
    let n
    await rules.withSecurityRulesDisabled(async (c) => void (n = (await getDocs(collection(c.firestore(), 'apiReplies'))).size))
    return n
  }
  const clean = async () => {
    worker.scheduled(null, env, { waitUntil: (p) => waits.push(p) })
    await Promise.all(waits.splice(0))
    return count()
  }
  assert.equal(await clean(), 1)
  await rules.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'apiReplies/old'), { expiresAt: 1 }))
  assert.equal(await count(), 2)
  assert.equal(await clean(), 1)
})
test('回数と1日の件数の上限は 429 と Retry-After', async () => {
  limited = true
  const r = await call('/api/v1/me', { token })
  assert.deepEqual([...code(r), r.headers.get('Retry-After')], [429, 'rate_limited', '60'])
  limited = false
  await rules.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), 'apiUsage/alice'), { day: new Date().toISOString().slice(0, 10), reads: 1, writes: 2000 })
  })
  const { token: other } = await issue('alice')
  assert.equal((await call('/api/v1/me', { token: other })).status, 429, '作り直しても同じ人なら止まる')
  const s = await call('/api/v1/me', { token })
  assert.equal(s.status, 429)
  assert.ok(Number(s.headers.get('Retry-After')) > 0)
})
test('トークンの発行は、本人のログインの証明がないとできない', async () => {
  const other = (await crypto.subtle.generateKey(rsa, true, ['sign', 'verify'])).privateKey
  const old = Math.floor(Date.now() / 1000) - 10
  for (const t of [
    undefined,
    'a.b.c',
    token,
    await idToken('alice', {}, other),
    await idToken('alice', { exp: old }),
    await idToken('alice', { aud: 'other' }),
    await idToken('alice', { iss: 'https://securetoken.google.com/other' }),
    await idToken('a/b'),
    await idToken(''),
  ])
    assert.equal((await call('/app/tokens', { token: t })).status, 401)
  const auth = { token: await idToken('alice'), method: 'POST' }
  for (const body of [{ name: '', write: true }, { name: 'x'.repeat(41), write: true }, { name: 'x' }]) assert.equal((await call('/app/tokens', { ...auth, body })).status, 422)
  for (let i = 0; i < 4; i++) assert.equal((await call('/app/tokens', { ...auth, body: { name: 'x', write: false } })).status, 200)
  assert.equal((await call('/app/tokens', { ...auth, body: { name: 'x', write: false } })).status, 422, '6個目は作れない')
})
test('アプリの画面からは、トークンの保存場所を読み書きできない', async () => {
  const db = rules.authenticatedContext('alice').firestore()
  for (const name of ['apiTokens', 'apiReplies', 'apiUsage']) {
    await assertFails(getDocs(collection(db, name)))
    await assertFails(setDoc(doc(db, `${name}/x`), { uid: 'alice' }))
  }
})
test('同じ PUT なら、version が古くても 409 にせず同じ結果を返す', async () => {
  const v = (await put('2027-01-10', { shiftTypeId: 'day' })).body.version
  const body = { shiftTypeId: 'night', expectedVersion: v }
  const a = await put('2027-01-10', body)
  const b = await put('2027-01-10', body)
  assert.deepEqual([a.status, b.status], [200, 200])
  assert.deepEqual(a.body, b.body)
})
test('全データの削除: トークンを全部失効し、本人の控えだけを消す', async () => {
  const bob = (await issue('bob')).token
  const send = (t) => call('/api/v1/shifts/batch', { method: 'PUT', token: t, body: { items: [{ date: '2027-02-01', shiftTypeId: 'day' }] }, headers: { 'Idempotency-Key': 'k' } })
  await send(token)
  await send(bob)
  assert.deepEqual((await call('/app/tokens', { method: 'DELETE', token: await idToken('alice') })).body, { tokens: [] })
  assert.deepEqual([(await call('/api/v1/me', { token })).status, (await call('/api/v1/me', { token: bob })).status], [401, 200])
  await rules.withSecurityRulesDisabled(async (c) => {
    assert.deepEqual((await getDocs(collection(c.firestore(), 'apiReplies'))).docs.map((d) => d.data().uid), ['bob'])
  })
})
test('でたらめなトークンでは Firestore を読まない。日本語の長い一括も通る', async () => {
  const before = globalThis.fetch
  let calls = 0
  globalThis.fetch = (...a) => (calls++, before(...a))
  await call('/api/v1/me', { token: `stc_live_${'a'.repeat(54)}` })
  globalThis.fetch = before
  assert.equal(calls, 0)
  const items = Array.from({ length: 62 }, (_, i) => ({ date: new Date(Date.UTC(2027, 1, 1 + i)).toISOString().slice(0, 10), shiftTypeId: 'day', note: 'あ'.repeat(2000) }))
  const text = JSON.stringify({ items }).replaceAll('あ', '\\u3042')
  assert.equal((await call('/api/v1/shifts/batch', { method: 'PUT', token, body: text })).status, 200)
})
test('変な値を送っても 500 にならず、送った文字がログに残らない', async () => {
  assert.equal((await batch([{ date: { toString: 1 }, shiftTypeId: 'day' }])).status, 422)
  await put('ひみつの文字', { shiftTypeId: 'day' })
  await range('ひみつの文字', 'x')
  assert.ok(!logs.join('').includes('ひみつの文字'))
})
test('CORS はアプリの画面からのトークン管理だけ。http は断る', async () => {
  const pre = await call('/app/tokens', { method: 'OPTIONS', headers: { Origin: ORIGIN } })
  assert.deepEqual([pre.status, pre.headers.get('Access-Control-Allow-Origin')], [204, ORIGIN])
  assert.equal((await call('/app/tokens', { headers: { Origin: 'https://evil.test' } })).headers.get('Access-Control-Allow-Origin'), null)
  assert.equal((await call('/api/v1/me', { token, headers: { Origin: ORIGIN } })).headers.get('Access-Control-Allow-Origin'), null)
  assert.equal((await call('/api/v1/health', { host: 'http://api.test' })).status, 403)
})
test('種別の一覧・ヘルスチェック・OpenAPI・無い道', async () => {
  const { shiftTypes } = (await call('/api/v1/shift-types', { token })).body
  assert.deepEqual(shiftTypes.map((t) => [t.id, t.sortOrder, t.active]), [['day', 1, true], ['night', 2, true], ['off', 3, true], ['hidden', 4, false]])
  assert.deepEqual([shiftTypes[0].startTime, shiftTypes[2].startTime], ['09:00', null])
  assert.deepEqual((await call('/api/v1/health')).body, { ok: true, version: '1' })
  const spec = (await call('/api/v1/openapi.json')).body
  assert.equal(spec.openapi, '3.1.0')
  assert.equal(spec.servers[0].url, `${HOST}/api/v1`)
  assert.deepEqual(code(await call('/api/v1/nope', { token })), [404, 'not_found'])
  assert.equal((await call('/')).status, 404)
  assert.equal((await call('/api/v1/shifts', { method: 'POST', token, body: {} })).status, 405)
})

/** 「全部」を選んだトークンと、予定の色・割り当てのボタン */
const full = async () => {
  const db = rules.authenticatedContext('alice').firestore()
  for (const p of [preset('red', '仕事', 1, { color: '#d50000' }), preset('blue', '', 0, { color: '#039be5' }), preset('holiday', '祝日', 0), preset('old', '旧', 2, { deletedAt: 1 })])
    await setDoc(doc(db, `users/alice/colorPresets/${p.id}`), p)
  for (const p of [preset('a1', '早番', 0), preset('a2', '隠した', 1, { hidden: true })]) await setDoc(doc(db, `users/alice/assignPresets/${p.id}`), p)
  const t = (await issue('alice', true, true)).token
  const api = (method, path, body, headers) => call(`/api/v1/${path}`, { method, token: t, body, headers })
  return { api, t, add: async (body) => (await api('POST', 'events', body)).body, on: async (from, to = from) => (await api('GET', `events?from=${from}&to=${to}`)).body }
}
const starts = (r) => r.occurrences.map((o) => o.startDate)
const appEvent = async (id, uid = 'alice') => (await getDoc(doc(rules.authenticatedContext(uid).firestore(), `users/${uid}/events/${id}`))).data()

test('権限: シフトだけのトークンでは予定と割り当てに届かない。見るだけのトークンでは変えられない', async () => {
  for (const p of ['days?from=2027-01-01&to=2027-01-31', 'events?from=2027-01-01&to=2027-01-31', 'events/x', 'assignment-types', 'event-colors'])
    assert.deepEqual(code(await call(`/api/v1/${p}`, { token })), [403, 'forbidden'], p)
  assert.equal((await call('/api/v1/events', { method: 'POST', token, body: { title: 'x', startDate: '2027-01-01' } })).status, 403)
  const { token: t, item } = await issue('alice', false, true)
  assert.deepEqual(item.scopes, ['shifts:read', 'calendar:read'])
  assert.equal((await call('/api/v1/events?from=2027-01-01&to=2027-01-31', { token: t })).status, 200)
  for (const [method, path] of [['POST', 'events'], ['PATCH', 'events/x'], ['DELETE', 'events/x'], ['PUT', 'days/2027-01-01']])
    assert.equal((await call(`/api/v1/${path}`, { method, token: t, ...(method === 'DELETE' ? {} : { body: {} }) })).status, 403, path)
  assert.deepEqual((await issue('alice')).item.scopes, ['shifts:read', 'shifts:write'], '前の版の画面から発行したもの')
})
test('1日の割り当てとメモ: シフトの無い日も見え、送った欄だけが変わる', async () => {
  const { api } = await full()
  await appSave('alice', '2027-01-05', { memo: 'メモだけ' })
  await appSave('alice', '2027-01-06', { shiftIds: ['day'], memo: 'm', assigns: [{ name: 'A', color: '#000000' }] })
  await appSave('alice', '2027-01-07', {})
  const { days } = (await api('GET', 'days?from=2027-01-01&to=2027-01-31')).body
  assert.deepEqual(days.map((d) => [d.date, d.shift?.label ?? null, d.assignments.length, d.note]), [['2027-01-05', null, 0, 'メモだけ'], ['2027-01-06', '日勤', 1, 'm']])
  assert.equal(days[1].version, days[1].shift.version)
  const r = await api('PUT', 'days/2027-01-06', { assignments: [{ assignmentTypeId: 'a1' }, { label: '会議', color: '#112233' }], expectedVersion: days[1].version })
  assert.deepEqual(r.body.assignments.map((a) => a.label), ['早番', '会議'])
  const d = await appRead('alice', '2027-01-06')
  assert.deepEqual([d.shiftIds, d.memo, d.assigns[1]], [['day'], 'm', { name: '会議', color: '#112233' }])
  assert.deepEqual(code(await api('PUT', 'days/2027-01-06', { note: 'z', expectedVersion: days[1].version })), [409, 'conflict'])
  const fresh = await api('PUT', 'days/2027-01-20', { note: 'n', expectedVersion: 0 })
  assert.deepEqual([fresh.status, fresh.body.note], [200, 'n'])
  assert.deepEqual((await api('GET', 'days?from=2027-01-20&to=2027-01-20')).body.days, [fresh.body])
  assert.deepEqual(code(await api('PUT', 'days/2027-01-06', { assignments: [{ assignmentTypeId: 'a2' }] })), [422, 'assignment_type_not_found'])
  for (const b of [{}, { assignments: 'x' }, { assignments: [null] }, { assignments: [{ label: 'x', color: 'red' }] }, { note: 1 }]) assert.equal((await api('PUT', 'days/2027-01-06', b)).status, 422)
})
test('予定: 追加・取得・変更・削除。アプリと同じ形で保存し、消すとゴミ箱へ', async () => {
  const { api, add, on } = await full()
  assert.deepEqual((await api('GET', 'event-colors')).body.eventColors.map((c) => c.id), ['blue', 'red'])
  const e = await add({ title: ' 歯医者 ', startDate: '2027-01-12' })
  assert.deepEqual([e.title, e.endDate, e.colorId, e.note, e.repeat], ['歯医者', '2027-01-12', 'blue', '', null])
  const saved = await appEvent(e.id)
  assert.deepEqual(Object.keys(saved).sort(), ['color', 'colorId', 'deletedAt', 'endDate', 'exDates', 'id', 'memo', 'repeat', 'startDate', 'title', 'updatedAt'])
  assert.deepEqual((await api('GET', `events/${e.id}`)).body, e)
  const c = (await api('PATCH', `events/${e.id}`, { startDate: '2027-01-13', colorId: 'red', note: 'x', expectedVersion: e.version })).body.events[0]
  assert.deepEqual([c.id, c.title, c.startDate, c.endDate, c.colorLabel, c.note, c.createdAt], [e.id, '歯医者', '2027-01-13', '2027-01-13', '仕事', 'x', e.createdAt])
  assert.deepEqual(code(await api('PATCH', `events/${e.id}`, { title: 'y', expectedVersion: e.version })), [409, 'conflict'])
  assert.deepEqual(code(await api('DELETE', `events/${e.id}?expectedVersion=${e.version}`)), [409, 'conflict'])
  assert.equal((await api('DELETE', `events/${e.id}`)).body.deleted, true)
  assert.ok((await appEvent(e.id)).deletedAt > 0)
  assert.equal((await api('DELETE', `events/${e.id}`)).body.deleted, false)
  assert.equal((await api('GET', `events/${e.id}`)).status, 404)
  assert.equal((await api('PATCH', `events/${e.id}`, { title: 'y' })).status, 404)
  assert.deepEqual(starts(await on('2027-01-01', '2027-01-31')), [])
})
test('予定の一覧: 範囲にかかる複数日と、前から続く繰り返しも出る', async () => {
  const { add, on } = await full()
  await add({ title: '旅行', startDate: '2026-12-30', endDate: '2027-01-02' })
  await add({ title: '毎週', startDate: '2026-11-02', repeat: { freq: 'weekly' } })
  await add({ title: '昔', startDate: '2026-11-02' })
  const r = await on('2027-01-01', '2027-01-12')
  assert.deepEqual(r.occurrences.map((o) => [o.title, o.startDate]), [['旅行', '2026-12-30'], ['毎週', '2027-01-04'], ['毎週', '2027-01-11']])
  assert.equal(r.events.length, 2)
})
test('繰り返しの予定: この日だけ・この日以降・すべて', async () => {
  const { api, add, on } = await full()
  const e = await add({ title: '会議', startDate: '2027-01-04', repeat: { freq: 'weekly', count: 5 } })
  const all = () => on('2027-01-01', '2027-03-31')
  assert.equal((await api('PATCH', `events/${e.id}`, { title: 'x' })).status, 422, '範囲を決めずには変えられない')
  assert.equal((await api('DELETE', `events/${e.id}`)).status, 422)
  assert.equal((await api('DELETE', `events/${e.id}?scope=this&occurrenceDate=2027-01-05`)).status, 422)
  await api('DELETE', `events/${e.id}?scope=this&occurrenceDate=2027-01-11`)
  assert.equal((await api('DELETE', `events/${e.id}?scope=this&occurrenceDate=2027-01-11`)).body.deleted, false)
  assert.deepEqual(starts(await all()), ['2027-01-04', '2027-01-18', '2027-01-25', '2027-02-01'])
  const one = (await api('PATCH', `events/${e.id}`, { startDate: '2027-01-19', scope: 'this', occurrenceDate: '2027-01-18' })).body.events
  assert.equal(one.length, 2)
  assert.deepEqual(starts(await all()), ['2027-01-04', '2027-01-19', '2027-01-25', '2027-02-01'])
  await api('PATCH', `events/${e.id}`, { title: '新', scope: 'following', occurrenceDate: '2027-01-25' })
  assert.deepEqual((await all()).occurrences.map((o) => o.title), ['会議', '会議', '新', '新'])
  await api('PATCH', `events/${e.id}`, { title: '全', scope: 'all' })
  assert.deepEqual((await all()).occurrences.map((o) => o.title), ['全', '会議', '新', '新'])
  const next = (await all()).events.find((x) => x.title === '新').id
  await api('DELETE', `events/${next}?scope=following&occurrenceDate=2027-02-01`)
  await api('DELETE', `events/${e.id}?scope=all`)
  assert.deepEqual(starts(await all()), ['2027-01-19', '2027-01-25'])
})
test('予定の追加は、同じ番号で送り直しても1件のまま。途中で変わったら読み直す', async () => {
  const { api, on } = await full()
  const body = { title: '歯医者', startDate: '2027-01-12' }
  const a = await api('POST', 'events', body, { 'Idempotency-Key': 'k' })
  assert.deepEqual((await api('POST', 'events', body, { 'Idempotency-Key': 'k' })).body, a.body)
  assert.equal((await on('2027-01-12')).events.length, 1)
  beforeCommit = async () => setDoc(doc(rules.authenticatedContext('alice').firestore(), `users/alice/events/${a.body.id}`), { ...(await appEvent(a.body.id)), memo: 'スマホで追加' })
  const r = await api('PATCH', `events/${a.body.id}`, { title: '眼科' })
  assert.deepEqual([r.body.events[0].title, r.body.events[0].note], ['眼科', 'スマホで追加'])
})
test('予定: 正しくない値は 422 で、何も保存しない。他人の予定には届かない', async () => {
  const { api, on } = await full()
  const ok = { title: 'x', startDate: '2027-01-12' }
  const bad = [{}, { title: 'x' }, { ...ok, title: ' ' }, { ...ok, title: 1 }, { ...ok, startDate: '2027-02-30' }, { ...ok, startDate: '9999-01-01' }, { ...ok, endDate: '2027-01-11' }, { ...ok, endDate: '2029-01-11' }, { ...ok, note: 1 },
    ...['x', [], { freq: 'hourly' }, { freq: 'daily', interval: 0 }, { freq: 'weekly', weekdays: [7] }, { freq: 'daily', until: '2027-01-01' }, { freq: 'daily', until: '2027-02-01', count: 3 }, { freq: 'daily', count: 1000 }].map((repeat) => ({ ...ok, repeat }))]
  for (const b of bad) assert.equal((await api('POST', 'events', b)).status, 422, JSON.stringify(b))
  for (const colorId of ['holiday', 'old', 'x']) assert.deepEqual(code(await api('POST', 'events', { ...ok, colorId })), [422, 'event_color_not_found'])
  assert.deepEqual((await on('2027-01-01', '2027-12-31')).events, [])
  const bob = (await issue('bob', true, true)).token
  const e = (await call('/api/v1/events', { method: 'POST', token: bob, body: ok })).body
  assert.equal(e.colorId, null, '色の設定が無くても作れる')
  assert.ok(!('colorId' in (await appEvent(e.id, 'bob'))))
  assert.equal((await api('GET', `events/${e.id}`)).status, 404)
  assert.equal((await api('DELETE', `events/${e.id}`)).body.deleted, false)
  assert.equal((await api('GET', 'events/..%2F..%2Fx')).status, 404)
  assert.ok(!logs.join('').includes('歯医者'))
})
test('繰り返しの予定: 最後の回を後ろへ動かせる。最初の回を消した後に繰り返しをやめても消えない', async () => {
  const { api, add, on } = await full()
  const e = await add({ title: '会議', startDate: '2027-01-04', repeat: { freq: 'weekly', until: '2027-01-18' } })
  assert.equal((await api('PATCH', `events/${e.id}`, { startDate: '2027-01-19', scope: 'this', occurrenceDate: '2027-01-18' })).status, 200)
  assert.deepEqual(starts(await on('2027-01-01', '2027-01-31')), ['2027-01-04', '2027-01-11', '2027-01-19'])
  await api('DELETE', `events/${e.id}?scope=this&occurrenceDate=2027-01-04`)
  await api('PATCH', `events/${e.id}`, { repeat: null, scope: 'all' })
  assert.deepEqual(starts(await on('2027-01-01', '2027-01-31')), ['2027-01-04', '2027-01-19'])
  assert.equal((await api('PATCH', `events/${e.id}`, { title: ' ' })).status, 422)
})
test('遠い年は断る。1年を超える予定も、日付以外は変えられる', async () => {
  const { api, add } = await full()
  const e = await add({ title: '遠い', startDate: '2000-01-01', repeat: { freq: 'yearly', interval: 999, count: 999 } })
  assert.equal((await api('GET', 'events?from=9999-01-01&to=9999-12-31')).status, 422)
  assert.equal((await api('DELETE', `events/${e.id}?scope=this&occurrenceDate=9999-12-31`)).status, 422)
  await setDoc(doc(rules.authenticatedContext('alice').firestore(), 'users/alice/events/long'), { ...(await appEvent(e.id)), id: 'long', repeat: null, startDate: '2027-01-01', endDate: '2029-01-01' })
  assert.equal((await api('PATCH', 'events/long', { title: '長い' })).status, 200)
})
