/** 他のアプリと共通の受け口。受け口のコードは apps-operator の webapp-feedback にある */
const URL_: string = import.meta.env.VITE_FEEDBACK_URL
export const MAX_FILES = 10
// TODO: [ASSUMPTION] 1つあたりの上限。受け口（Google Apps Script）が1回で受け取れる量に余裕を見て決めた。Code.gs と合わせる
export const MAX_MB = 20
// TODO: [ASSUMPTION] 画面の文字が読める範囲で小さくする、写真の長い辺（px）
const EDGE = 2400
// TODO: [ASSUMPTION] JPEG の画質
const QUALITY = 0.85
const TYPES = /^(image\/(jpeg|png|webp|gif|heic|heif)|video\/(mp4|quicktime|webm|3gpp))$/

/** 写真は縮めて送る。撮影場所などの情報もここで消える。縮められない形式は元のまま */
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const img = await createImageBitmap(file)
    const k = Math.min(1, EDGE / Math.max(img.width, img.height))
    const c = document.createElement('canvas')
    c.width = Math.round(img.width * k)
    c.height = Math.round(img.height * k)
    const g = c.getContext('2d')!
    // JPEG は透明を持てず黒くなるので、白を敷く
    g.fillStyle = '#fff'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(img, 0, 0, c.width, c.height)
    img.close()
    return await new Promise<Blob>((ok) => c.toBlob((b) => ok(b ?? file), 'image/jpeg', QUALITY))
  } catch {
    return file
  }
}

/** 送れる形にする。送れないときは理由を投げる */
export async function prepare(file: File): Promise<Blob> {
  const b = await shrink(file)
  if (!TYPES.test(b.type)) throw new Error(`「${file.name}」は、送れない種類のファイルです。`)
  if (b.size > MAX_MB * 1024 * 1024) throw new Error(`「${file.name}」は${MAX_MB}MBを超えているので送れません。短く切ると送れます。`)
  return b
}

const base64 = (b: Blob) =>
  new Promise<string>((ok, ng) => {
    const r = new FileReader()
    r.onload = () => ok((r.result as string).split(',')[1])
    r.onerror = () => ng(r.error)
    r.readAsDataURL(b)
  })

async function post(body: object): Promise<{ ticket?: string }> {
  // text/plain にすると、受け口が答えられない事前確認（CORS の preflight）が起きない
  const res = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
  const r = await res.json()
  if (!r.ok) throw new Error(r.error)
  return r
}

/** id は、返事が届かず送り直したときに二重に記録しないための番号 */
export const sendText = (f: { id: string; version: string; message: string; contact: string; website: string; files: number }) =>
  post({ app: 'shift-calendar', lang: 'ja', ...f })
/** index も、送り直したときに二重に保存しないための番号 */
export const sendFile = async (ticket: string, index: number, b: Blob) =>
  post({ action: 'file', ticket, index, type: b.type, data: await base64(b) })
