import { base64url, pemToDer } from './bytes.ts'

interface Limiter {
  limit: (o: { key: string }) => Promise<{ success: boolean }>
}
export interface Env {
  PROJECT_ID: string
  APP_ORIGINS: string
  /** サービスアカウントの鍵（JSON）。Cloudflare の secret に置く */
  SERVICE_ACCOUNT: string
  /** トークンの検査部を作る秘密の文字。これも secret に置く */
  TOKEN_KEY: string
  TOKEN_LIMIT: Limiter
  IP_LIMIT: Limiter
  /** テスト用。Firestore Emulator の場所 */
  FIRESTORE_URL?: string
}

type Value = Record<string, unknown>
export type Fields = Record<string, unknown>
export interface Doc {
  path: string
  data: Fields
  createTime: string
  updateTime: string
}
export type Precondition = { exists: boolean } | { updateTime: string }
export type Write =
  | { path: string; data: Fields; /** 書き換える欄。無ければ全体を置き換える */ only?: string[]; add?: Record<string, number>; when?: Precondition }
  | { path: string; drop: true }

const encode = (x: unknown): Value => {
  if (x === null || x === undefined) return { nullValue: null }
  if (typeof x === 'string') return { stringValue: x }
  if (typeof x === 'boolean') return { booleanValue: x }
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x }
  if (Array.isArray(x)) return { arrayValue: { values: x.map(encode) } }
  return { mapValue: { fields: encodeAll(x as Fields) } }
}
const encodeAll = (o: Fields) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, encode(v)]))
const decode = (v: Value): unknown => {
  if ('integerValue' in v) return Number(v.integerValue)
  if ('arrayValue' in v) return ((v.arrayValue as { values?: Value[] }).values ?? []).map(decode)
  if ('mapValue' in v) return decodeAll((v.mapValue as { fields?: Record<string, Value> }).fields)
  return Object.values(v)[0]
}
const decodeAll = (f: Record<string, Value> = {}): Fields => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, decode(v)]))

/** 読んだ後に別の変更が入った。読み直してやり直す */
export class Changed extends Error {}

/** アクセストークンの使い回し。期限の1分前に取り直す */
let cached = { token: '', until: 0 }
async function accessToken(env: Env): Promise<string> {
  if (cached.until > Date.now()) return cached.token
  let sa: { client_email: string; private_key: string }
  try {
    sa = JSON.parse(env.SERVICE_ACCOUNT)
  } catch {
    // 元の例外の文には鍵の一部が載ることがあるので、捨てる
    throw new Error('SERVICE_ACCOUNT is not valid JSON')
  }
  const now = Math.floor(Date.now() / 1000)
  const url = 'https://oauth2.googleapis.com/token'
  const part = (o: object) => base64url(new TextEncoder().encode(JSON.stringify(o)))
  const head = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: url,
    iat: now,
    exp: now + 3600,
  })}`
  const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), rsa, false, ['sign'])
  const sign = base64url(new Uint8Array(await crypto.subtle.sign(rsa.name, key, new TextEncoder().encode(head))))
  const res = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${sign}` }),
  })
  if (!res.ok) throw new Error(`google token ${res.status}`)
  const r = (await res.json()) as { access_token: string; expires_in: number }
  cached = { token: r.access_token, until: Date.now() + (r.expires_in - 60) * 1000 }
  return cached.token
}

/** Firestore の REST。1回のリクエストの間だけ使い、読み書きした件数を数える */
export class Db {
  reads = 0
  writes = 0
  private env: Env
  private root: string
  constructor(env: Env) {
    this.env = env
    this.root = `projects/${env.PROJECT_ID}/databases/(default)/documents`
  }
  private async call(action: string, body: object, parent = ''): Promise<unknown> {
    const base = this.env.FIRESTORE_URL ?? 'https://firestore.googleapis.com'
    const res = await fetch(`${base}/v1/${this.root}${parent && `/${parent}`}:${action}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken(this.env)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.ok) return res.json()
    const e = (await res.json().catch(() => ({}))) as { error?: { status?: string } }
    const status = e.error?.status ?? ''
    if (action === 'commit' && ['ABORTED', 'FAILED_PRECONDITION', 'ALREADY_EXISTS', 'NOT_FOUND'].includes(status)) throw new Changed()
    // 本文には書き込んだ内容が載ることがあるので、記録には種類だけを残す
    throw new Error(`firestore ${action} ${res.status} ${status}`)
  }
  private doc(d: { name: string; fields?: Record<string, Value>; createTime: string; updateTime: string }): Doc {
    return { path: d.name.slice(this.root.length + 1), data: decodeAll(d.fields), createTime: d.createTime, updateTime: d.updateTime }
  }
  /** 無いものは結果に入らない */
  async get(paths: string[]): Promise<Map<string, Doc>> {
    const r = (await this.call('batchGet', { documents: paths.map((p) => `${this.root}/${p}`) })) as { found?: Parameters<Db['doc']>[0] }[]
    this.reads += paths.length
    return new Map(r.flatMap((x) => (x.found ? [this.doc(x.found)] : [])).map((d) => [d.path, d]))
  }
  async query(parent: string, collectionId: string, where: [string, string, unknown][], o: { limit?: number; /** 中身を読まず、場所だけを受け取る */ bare?: boolean } = {}): Promise<Doc[]> {
    const filters = where.map(([fieldPath, op, v]) =>
      v === null ? { unaryFilter: { field: { fieldPath }, op: 'IS_NULL' } } : { fieldFilter: { field: { fieldPath }, op, value: encode(v) } },
    )
    const r = (await this.call(
      'runQuery',
      {
        structuredQuery: {
          from: [{ collectionId }],
          ...(o.bare ? { select: { fields: [{ fieldPath: '__name__' }] } } : {}),
          ...(filters.length ? { where: { compositeFilter: { op: 'AND', filters } } } : {}),
          ...(o.limit ? { limit: o.limit } : {}),
        },
      },
      parent,
    )) as { document?: Parameters<Db['doc']>[0] }[]
    const docs = r.flatMap((x) => (x.document ? [this.doc(x.document)] : []))
    this.reads += Math.max(1, docs.length)
    return docs
  }
  /** 全部書くか、1つも書かないか。返すのは、それぞれの更新時刻 */
  async commit(writes: Write[]): Promise<string[]> {
    if (!writes.length) return []
    const r = (await this.call('commit', {
      writes: writes.map((w) => {
        const name = `${this.root}/${w.path}`
        if ('drop' in w) return { delete: name }
        return {
          update: { name, fields: encodeAll(w.data) },
          ...(w.only ? { updateMask: { fieldPaths: w.only } } : {}),
          ...(w.add ? { updateTransforms: Object.entries(w.add).map(([fieldPath, n]) => ({ fieldPath, increment: encode(n) })) } : {}),
          ...(w.when ? { currentDocument: w.when } : {}),
        }
      }),
    })) as { commitTime: string; writeResults: { updateTime?: string }[] }
    this.writes += writes.length
    return r.writeResults.map((x) => x.updateTime ?? r.commitTime)
  }
}
