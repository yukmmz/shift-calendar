import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import type { Snapshot, Store } from './data/core.ts'
import { leave, redirectError, signIn, watchUser } from './data/firebase.ts'
import { openStore } from './data/store.ts'
import { InstallGuide, installed } from './ui/InstallGuide.tsx'
import { Main } from './ui/Main.tsx'

const DEMO = import.meta.env.DEV && new URLSearchParams(location.search).has('demo')

export function App() {
  /** undefined = まだ分からない、null = ログインしていない */
  const [uid, setUid] = useState<string | null | undefined>()
  const [store, setStore] = useState<Store>()
  const [snap, setSnap] = useState<Snapshot>()
  const [error, setError] = useState('')
  const { needRefresh, updateServiceWorker } = useRegisterSW()

  const fail = (e: Error) => setError(e.message)
  useEffect(() => {
    if (DEMO) return setUid('demo')
    redirectError(fail)
    return watchUser((u) => setUid(u?.uid ?? null))
  }, [])

  useEffect(() => {
    if (!uid) return
    let live = true
    let opened: Store | undefined
    const begin = (s: Store) => {
      if (!live) return s.close()
      opened = s
      setStore(s)
    }
    if (DEMO) void import('./data/demo.ts').then((m) => begin(m.openDemo(setSnap)))
    else begin(openStore(uid, setSnap, fail))
    return () => {
      live = false
      opened?.close()
      setStore(undefined)
      setSnap(undefined)
    }
  }, [uid])

  return (
    <div id="app">
      {needRefresh[0] && (
        <div className="bar">
          <span>新しい版があります</span>
          <button onClick={() => void updateServiceWorker(true)}>更新</button>
        </div>
      )}
      {error && (
        <div className="bar bad" role="alert">
          <span>うまくいきませんでした: {error}</span>
          <button onClick={() => setError('')}>閉じる</button>
        </div>
      )}
      {uid === null ? (
        <main className="login">
          <img src="/icon.svg" alt="" width="88" height="88" />
          <h1>シフトタップカレンダー</h1>
          <p>シフトを1日1タップで入れられるカレンダーです。</p>
          <button className="main" onClick={() => signIn().catch(fail)}>
            Google でログイン
          </button>
          <p className="note">
            データは本人だけが見られる設定です。ただし、管理者は仕組み上見ることができます。患者さんの名前など、仕事上の秘密は書かないでください。
          </p>
          {!installed() && <InstallGuide />}
        </main>
      ) : store && snap ? (
        <Main store={store} snap={snap} onLeave={() => leave().catch(fail)} />
      ) : (
        <p className="wait">読み込み中…</p>
      )}
    </div>
  )
}
