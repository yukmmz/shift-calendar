/** 返すエラー。message と details は連携側に見えるので、内部の事情を入れない */
export class ApiError extends Error {
  status: number
  code: string
  details: object
  retryAfter?: number
  constructor(status: number, code: string, message: string, details: object = {}, retryAfter?: number) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
    this.retryAfter = retryAfter
  }
}
export const invalid = (message: string, details: object = {}) => new ApiError(422, 'validation_error', message, details)

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  })

export const errorJson = (e: ApiError, headers: Record<string, string> = {}) =>
  json({ error: { code: e.code, message: e.message, details: e.details } }, e.status, {
    ...headers,
    ...(e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {}),
    ...(e.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}),
  })

// TODO: [ASSUMPTION] 受け取る本文の上限（文字）。62日分のメモが全部上限の長さで、\uXXXX の形で届いても収まる大きさ
const MAX_BODY = 1_000_000
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > MAX_BODY) throw invalid('request body is too large')
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw invalid('request body must be valid JSON')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('request body must be a JSON object')
  return body as Record<string, unknown>
}
