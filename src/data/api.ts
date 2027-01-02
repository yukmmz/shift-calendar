import { auth } from './firebase.ts'

/** 外部連携の API の場所（例 https://shift-calendar.xxx.workers.dev）。空なら、メニューに出さない */
export const API_URL: string = import.meta.env.VITE_API_URL ?? ''

/** 日時はミリ秒。トークンの全文は含まれない */
export interface ApiToken {
  id: string
  name: string
  scopes: string[]
  createdAt: number
  lastUsedAt: number | null
  last4: string
}

async function call<T>(method: string, path: string, body?: object): Promise<T> {
  const mine = await auth.currentUser?.getIdToken()
  const res = await fetch(`${API_URL}/app/${path}`, {
    method,
    headers: { Authorization: `Bearer ${mine}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}
type List = { tokens: ApiToken[] }
export const listTokens = async () => (await call<List>('GET', 'tokens')).tokens
/** token は全文。この返事でしか受け取れない */
export const createToken = (name: string, all: boolean, write: boolean) =>
  call<{ token: string; item: ApiToken }>('POST', 'tokens', { name, all, write })
/** 全データの削除のとき。トークンを全部失効し、サーバーの控えも消す */
export const revokeAll = () => call<List>('DELETE', 'tokens')
/** 残りの一覧を返す */
export const revokeToken = async (id: string) => (await call<List>('DELETE', `tokens/${id}`)).tokens
