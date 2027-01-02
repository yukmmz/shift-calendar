import { authenticate, createToken, listTokens, need, recordUse, revokeTokens, signedIn } from './auth.ts'
import type { Caller } from './auth.ts'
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
  const date = /^shifts\/([^/]+)$/.exec(path)?.[1]
  const batch = date === 'batch'
  if (!['me', 'shift-types', 'shifts'].includes(path) && !date) throw notFound()
  allow(method, ...(batch ? ['PUT'] : date ? ['PUT', 'DELETE'] : ['GET']))

  const db = new Db(env)
  let caller: Caller | undefined
  let dates: unknown = date && !batch ? logged(date) : undefined
  let status = 500
  try {
    caller = await authenticate(req, env, db)
    const { uid } = caller
    let body: unknown
    if (path === 'me') body = { user: { id: uid, timezone: 'Asia/Tokyo', scopes: caller.scopes } }
    else if (method === 'GET') {
      need(caller, 'shifts:read')
      if (path === 'shifts') dates = ['from', 'to'].map((k) => logged(url.searchParams.get(k)))
      body = path === 'shifts' ? await shiftsIn(db, uid, url.searchParams) : { shiftTypes: await shiftTypes(db, uid) }
    } else {
      need(caller, 'shifts:write')
      if (method === 'DELETE') body = await deleteShift(db, uid, date!)
      else {
        const sent = await readBody(req)
        if (batch) {
          const items = Array.isArray(sent.items) ? sent.items : []
          dates = items.slice(0, 62).map((i) => logged(i?.date))
          body = await putBatch(db, uid, caller.tokenId, req.headers.get('Idempotency-Key'), sent)
        } else body = await putShift(db, uid, date!, sent)
      }
    }
    status = 200
    return json(body)
  } catch (e) {
    const err = toError(e)
    status = err.status
    return errorJson(err)
  } finally {
    // 監査ログ。メモの本文とトークンは書かない
    console.log(JSON.stringify({ at: new Date().toISOString(), tokenId: caller?.tokenId ?? null, method, path: date && !batch ? 'shifts/{date}' : path, dates, status }))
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
