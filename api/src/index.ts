import { authenticate, createToken, listTokens, need, recordUse, revokeTokens, signedIn } from './auth.ts'
import type { Caller, Scope } from './auth.ts'
import { assignmentTypes, listDays, putDay } from './days.ts'
import { createEvent, deleteEvent, eventColors, getEvent, listEvents, patchEvent } from './events.ts'
import { Db } from './firestore.ts'
import type { Env } from './firestore.ts'
import { ApiError, errorJson, invalid, json, readBody } from './http.ts'
import { openapi } from './openapi.ts'
import { isDate } from '../../src/logic/date.ts'
import { cleanUp, deleteShift, dropReplies, putBatch, putShift, shiftsIn, shiftTypes } from './shifts.ts'

interface Context {
  waitUntil: (p: Promise<unknown>) => void
}
/** 記録してよい日付か。相手が送ってきた文字をそのままログに残さない */
const logged = (x: unknown) => (isDate(x) ? x : null)
const notFound = () => new ApiError(404, 'not_found', 'no such endpoint')
const toError = (e: unknown) => {
  if (e instanceof ApiError) return e
  // 利用者のデータやトークンが載らないよう、自分で作った短い文だけが入る
  console.error(JSON.stringify({ error: e instanceof Error ? e.message : 'unknown' }))
  return new ApiError(500, 'internal_error', 'something went wrong')
}
const allow = (method: string, ...list: string[]) => {
  if (!list.includes(method)) throw new ApiError(405, 'method_not_allowed', `use ${list.join(' or ')}`)
}

/** 1つの操作に渡すもの。arg は道の中の日付か予定の id */
interface Call {
  db: Db
  caller: Caller
  arg: string
  query: URLSearchParams
  key: string | null
  body: () => Promise<Record<string, unknown>>
}
type Route = [path: RegExp, label: string, methods: Record<string, [scope: Scope | null, run: (c: Call) => Promise<unknown>]>]

const ROUTES: Route[] = [
  [/^me$/, 'me', { GET: [null, async ({ caller }) => ({ user: { id: caller.uid, timezone: 'Asia/Tokyo', scopes: caller.scopes } })] }],
  [/^shift-types$/, 'shift-types', { GET: ['shifts:read', async ({ db, caller }) => ({ shiftTypes: await shiftTypes(db, caller.uid) })] }],
  [/^shifts$/, 'shifts', { GET: ['shifts:read', ({ db, caller, query }) => shiftsIn(db, caller.uid, query)] }],
  [/^shifts\/batch$/, 'shifts/batch', { PUT: ['shifts:write', async ({ db, caller, key, body }) => putBatch(db, caller.uid, caller.tokenId, key, await body())] }],
  [
    /^shifts\/([^/]+)$/,
    'shifts/{date}',
    {
      PUT: ['shifts:write', async ({ db, caller, arg, body }) => putShift(db, caller.uid, arg, await body())],
      DELETE: ['shifts:write', ({ db, caller, arg }) => deleteShift(db, caller.uid, arg)],
    },
  ],
  [/^assignment-types$/, 'assignment-types', { GET: ['calendar:read', async ({ db, caller }) => ({ assignmentTypes: await assignmentTypes(db, caller.uid) })] }],
  [/^days$/, 'days', { GET: ['calendar:read', ({ db, caller, query }) => listDays(db, caller.uid, query)] }],
  [/^days\/([^/]+)$/, 'days/{date}', { PUT: ['calendar:write', async ({ db, caller, arg, body }) => putDay(db, caller.uid, arg, await body())] }],
  [/^event-colors$/, 'event-colors', { GET: ['calendar:read', async ({ db, caller }) => ({ eventColors: await eventColors(db, caller.uid) })] }],
  [
    /^events$/,
    'events',
    {
      GET: ['calendar:read', ({ db, caller, query }) => listEvents(db, caller.uid, query)],
      POST: ['calendar:write', async ({ db, caller, key, body }) => createEvent(db, caller.uid, caller.tokenId, key, await body())],
    },
  ],
  // TODO: [ASSUMPTION] id の長さの上限。アプリの id は36文字
  [
    /^events\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})$/,
    'events/{id}',
    {
      GET: ['calendar:read', ({ db, caller, arg }) => getEvent(db, caller.uid, arg)],
      PATCH: ['calendar:write', async ({ db, caller, arg, body }) => patchEvent(db, caller.uid, arg, await body())],
      DELETE: ['calendar:write', ({ db, caller, arg, query }) => deleteEvent(db, caller.uid, arg, query)],
    },
  ],
]

/** 監査ログに残す対象の日付 */
const datesOf = (arg: string, query: URLSearchParams, sent: Record<string, unknown>) =>
  Array.isArray(sent.items) ? sent.items.slice(0, 62).map((i) => logged(i?.date)) : [arg, query.get('from'), query.get('to'), query.get('occurrenceDate'), sent.startDate, sent.occurrenceDate].filter(isDate)

/** 連携側が呼ぶ API。/api/v1/ の後ろを path で受け取る */
async function v1(req: Request, url: URL, path: string, env: Env, ctx: Context): Promise<Response> {
  const { method } = req
  if (path === 'health') {
    allow(method, 'GET')
    return json({ ok: true, version: '1' })
  }
  if (path === 'openapi.json') {
    allow(method, 'GET')
    return json(openapi(url.origin))
  }
  const route = ROUTES.find(([re]) => re.test(path))
  if (!route) throw notFound()
  const [re, label, methods] = route
  allow(method, ...Object.keys(methods))
  const [scope, run] = methods[method]

  const db = new Db(env)
  const query = url.searchParams
  const arg = re.exec(path)![1] ?? ''
  let caller: Caller | undefined
  let sent: Record<string, unknown> = {}
  let status = 500
  try {
    caller = await authenticate(req, env, db)
    if (scope) need(caller, scope)
    const body = await run({ db, caller, arg, query, key: req.headers.get('Idempotency-Key'), body: async () => (sent = await readBody(req)) })
    status = 200
    return json(body)
  } catch (e) {
    const err = toError(e)
    status = err.status
    return errorJson(err)
  } finally {
    // 監査ログ。タイトル・メモの本文・トークンは書かない
    console.log(JSON.stringify({ at: new Date().toISOString(), tokenId: caller?.tokenId ?? null, method, path: label, dates: datesOf(arg, query, sent), status }))
    if (caller) ctx.waitUntil(recordUse(caller, db).catch((e: Error) => console.error(JSON.stringify({ error: `use: ${e.message}` }))))
  }
}

/** アプリの画面が呼ぶ、トークンの一覧・発行・失効 */
async function app(req: Request, path: string, env: Env): Promise<unknown> {
  const id = /^tokens\/([0-9a-f-]{36})$/.exec(path)?.[1]
  if (path !== 'tokens' && !id) throw notFound()
  allow(req.method, ...(id ? ['DELETE'] : ['GET', 'POST', 'DELETE']))
  const uid = await signedIn(req, env)
  const db = new Db(env)
  if (req.method === 'DELETE') {
    await revokeTokens(db, uid, id)
    if (!id) await dropReplies(db, uid)
  } else if (req.method === 'POST') return createToken(db, env, uid, await readBody(req))
  return { tokens: await listTokens(db, uid) }
}

export default {
  async fetch(req: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(req.url)
    // 画面からの操作だけ、アプリの画面に限って別ドメインからの呼び出しを認める
    const origin = req.headers.get('Origin') ?? ''
    const fromApp = url.pathname.startsWith('/app/') && env.APP_ORIGINS.split(',').includes(origin)
    const cors: Record<string, string> = fromApp ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}
    try {
      if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new ApiError(403, 'forbidden', 'use https')
      if (fromApp && req.method === 'OPTIONS') {
        // TODO: [ASSUMPTION] ブラウザが許可を覚えておく秒数
        return new Response(null, {
          status: 204,
          headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' },
        })
      }
      // でたらめなトークンを大量に送られて、Firestore の無料枠を使い切らないようにする
      if (!(await env.IP_LIMIT.limit({ key: req.headers.get('CF-Connecting-IP') ?? '' })).success) throw new ApiError(429, 'rate_limited', 'too many requests', {}, 60)
      let path: string
      try {
        path = decodeURIComponent(url.pathname)
      } catch {
        throw invalid('the path is not valid')
      }
      if (path.startsWith('/api/v1/')) return await v1(req, url, path.slice(8), env, ctx)
      if (path.startsWith('/app/')) return json(await app(req, path.slice(5), env), 200, cors)
      throw notFound()
    } catch (e) {
      return errorJson(toError(e), cors)
    }
  },
  scheduled: (_: unknown, env: Env, ctx: Context) => ctx.waitUntil(cleanUp(new Db(env))),
}
