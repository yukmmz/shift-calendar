import { base64url, fromBase64url, hmac, sha256 } from './bytes.ts'
import type { Db, Doc, Env } from './firestore.ts'
import { ApiError, invalid } from './http.ts'

/** calendar は、割り当て・シフトの無い日のメモ・予定 */
export type Scope = 'shifts:read' | 'shifts:write' | 'calendar:read' | 'calendar:write'
export interface Caller {
  uid: string
  scopes: Scope[]
  /** 監査ログ用の番号。トークンの文字やハッシュではない */
  tokenId: string
  doc: Doc
  /** 今日の件数を、もう数え始めているか */
  counting: boolean
}

const PREFIX = 'stc_live_'
/** 乱数32バイト（43文字）と検査部（11文字） */
const FORM = new RegExp(`^[Bb]earer +(${PREFIX}([A-Za-z0-9_-]{43})([A-Za-z0-9_-]{11}))$`)
/** 検査部。でたらめなトークンを、Firestore を読まずに断るため */
const checkOf = async (env: Env, random: string) => (await hmac(env.TOKEN_KEY, random)).slice(0, 11)

const utcDay = () => new Date().toISOString().slice(0, 10)
/**
 * 1人の連携が1日に読み書きできる件数。無料枠（全利用者で1日に読み5万・書き2万）を連携が使い切り、
 * アプリまで止まるのを防ぐ。1か月分の読み取りは、読み約45件・書き1件
 */
// TODO: [ASSUMPTION] 無料枠の5分の1と10分の1とした
const READS_PER_DAY = 10_000
const WRITES_PER_DAY = 2_000
// TODO: [ASSUMPTION] 1人が持てるトークンの数、名前の長さ、最終使用日時を書き直す間隔
const MAX_TOKENS = 5
const MAX_NAME = 40
const USED_MS = 10 * 60_000

/** もう断ると決まったトークン。同じ相手が繰り返しても Firestore を読まない。値は断る期限 */
const refused = new Map<string, number>()
function refuse(hash: string, until: number) {
  // TODO: [ASSUMPTION] 覚える数。メモリを使いすぎないための上限
  if (refused.size >= 1000) refused.clear()
  refused.set(hash, until)
}

const unauthorized = () => new ApiError(401, 'unauthorized', 'missing, invalid or revoked token')
const nextDay = () => (Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000
const overLimit = () => new ApiError(429, 'rate_limited', 'daily limit reached', {}, Math.ceil((nextDay() - Date.now()) / 1000))

/** API のトークンから持ち主を決める。持ち主はここでしか決まらず、リクエストの中身では変えられない */
export async function authenticate(req: Request, env: Env, db: Db): Promise<Caller> {
  const [, token, random, check] = FORM.exec(req.headers.get('Authorization') ?? '') ?? []
  if (!token || check !== (await checkOf(env, random))) throw unauthorized()
  const hash = await sha256(token)
  if (!(await env.TOKEN_LIMIT.limit({ key: hash })).success) throw new ApiError(429, 'rate_limited', 'too many requests', {}, 60)
  const until = refused.get(hash) ?? 0
  if (until === Infinity) throw unauthorized()
  if (until > Date.now()) throw overLimit()

  const path = `apiTokens/${hash}`
  const doc = (await db.get([path])).get(path)
  if (!doc) throw unauthorized()
  if (doc.data.revokedAt !== null) {
    refuse(hash, Infinity)
    throw unauthorized()
  }
  const uid = doc.data.uid as string
  const usage = (await db.get([`apiUsage/${uid}`])).get(`apiUsage/${uid}`)
  const counting = usage?.data.day === utcDay()
  if (counting && ((usage.data.reads as number) >= READS_PER_DAY || (usage.data.writes as number) >= WRITES_PER_DAY)) {
    refuse(hash, nextDay())
    throw overLimit()
  }
  return { uid, scopes: doc.data.scopes as Scope[], tokenId: doc.data.id as string, doc, counting }
}
export function need(c: Caller, scope: Scope) {
  if (!c.scopes.includes(scope)) throw new ApiError(403, 'forbidden', `this token does not have the ${scope} scope`)
}

/** その日に読み書きした件数と、最後に使った日時を残す */
export function recordUse(c: Caller, db: Db) {
  const used = Date.now() - ((c.doc.data.lastUsedAt as number | null) ?? 0) > USED_MS
  const count = { reads: db.reads, writes: db.writes + (used ? 2 : 1) }
  const path = `apiUsage/${c.uid}`
  return db.commit([
    c.counting ? { path, data: {}, only: [], add: count } : { path, data: { day: utcDay(), ...count } },
    ...(used ? [{ path: c.doc.path, data: { lastUsedAt: Date.now() }, only: ['lastUsedAt'], when: { exists: true } }] : []),
  ])
}

type Jwk = JsonWebKey & { kid: string }
let keys: { list: Jwk[]; until: number } = { list: [], until: 0 }
async function googleKey(kid: string): Promise<Jwk | undefined> {
  if (keys.until < Date.now()) {
    const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
    if (!res.ok) throw new Error(`google keys ${res.status}`)
    // TODO: [ASSUMPTION] 期限が書かれていないときは5分だけ使う
    const age = Number(/max-age=(\d+)/.exec(res.headers.get('Cache-Control') ?? '')?.[1] ?? 300)
    keys = { list: ((await res.json()) as { keys: Jwk[] }).keys, until: Date.now() + age * 1000 }
  }
  return keys.list.find((k) => k.kid === kid)
}

/** アプリの画面からの操作。Firebase のログインの証明を確かめて、本人の uid を返す */
export async function signedIn(req: Request, env: Env): Promise<string> {
  const fail = () => new ApiError(401, 'unauthorized', 'sign in again')
  const jwt = /^Bearer +(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1].split('.')
  if (jwt?.length !== 3) throw fail()
  let head, body, sign
  try {
    const read = (s: string) => JSON.parse(new TextDecoder().decode(fromBase64url(s)))
    head = read(jwt[0]) as { alg?: string; kid?: string }
    body = read(jwt[1]) as { iss?: string; aud?: string; sub?: string; exp?: number; iat?: number; auth_time?: number }
    sign = fromBase64url(jwt[2])
  } catch {
    throw fail()
  }
  const now = Date.now() / 1000
  // TODO: [ASSUMPTION] 時計のずれを認める秒数
  const SKEW = 60
  if (head?.alg !== 'RS256' || !head.kid) throw fail()
  if (body?.aud !== env.PROJECT_ID || body.iss !== `https://securetoken.google.com/${env.PROJECT_ID}`) throw fail()
  if (!((body.exp ?? 0) > now && (body.iat ?? Infinity) <= now + SKEW && (body.auth_time ?? Infinity) <= now + SKEW)) throw fail()
  if (typeof body.sub !== 'string' || !/^[^/]{1,128}$/.test(body.sub)) throw fail()
  const jwk = await googleKey(head.kid)
  if (!jwk) throw fail()
  const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey('jwk', jwk, rsa, false, ['verify'])
  if (!(await crypto.subtle.verify(rsa.name, key, sign, new TextEncoder().encode(`${jwt[0]}.${jwt[1]}`)))) throw fail()
  return body.sub
}

const active = (db: Db, uid: string) =>
  db.query('', 'apiTokens', [
    ['uid', 'EQUAL', uid],
    ['revokedAt', 'EQUAL', null],
  ])
const view = ({ id, name, scopes, createdAt, lastUsedAt, last4 }: Record<string, unknown>) => ({ id, name, scopes, createdAt, lastUsedAt, last4 })

export const listTokens = async (db: Db, uid: string) =>
  (await active(db, uid)).map((d) => view(d.data)).sort((a, b) => (b.createdAt as number) - (a.createdAt as number))

/** 全文を返すのはこの1回だけ。保存するのはハッシュ */
export async function createToken(db: Db, env: Env, uid: string, body: Record<string, unknown>) {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > MAX_NAME) throw invalid(`name must be 1 to ${MAX_NAME} characters`)
  if (typeof body.write !== 'boolean') throw invalid('write must be true or false')
  // 省かれたら（v0.5.0 の画面）シフトとメモだけ
  if (body.all !== undefined && typeof body.all !== 'boolean') throw invalid('all must be true or false')
  const areas = body.all ? ['shifts', 'calendar'] : ['shifts']
  if ((await active(db, uid)).length >= MAX_TOKENS) throw invalid(`at most ${MAX_TOKENS} tokens`, { max: MAX_TOKENS })
  const random = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const token = PREFIX + random + (await checkOf(env, random))
  const data = {
    id: crypto.randomUUID(),
    uid,
    name,
    scopes: areas.flatMap((a) => (body.write ? [`${a}:read`, `${a}:write`] : [`${a}:read`])),
    createdAt: Date.now(),
    lastUsedAt: null,
    revokedAt: null,
    last4: token.slice(-4),
  }
  await db.commit([{ path: `apiTokens/${await sha256(token)}`, data, when: { exists: false } }])
  return { token, item: view(data) }
}

/** id を省くと全部を失効する */
export async function revokeTokens(db: Db, uid: string, id?: string) {
  const list = (await active(db, uid)).filter((d) => !id || d.data.id === id)
  await db.commit(list.map((d) => ({ path: d.path, data: { revokedAt: Date.now() }, only: ['revokedAt'], when: { exists: true } })))
}
