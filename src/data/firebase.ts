import { initializeApp } from 'firebase/app'
import { getAuth, getRedirectResult, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth'
import type { User } from 'firebase/auth'
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore'

const env = import.meta.env
const projectId: string = env.VITE_FIREBASE_PROJECT_ID

const app = initializeApp({
  // ウェブ用の apiKey は公開してよい識別子。データは firestore.rules が守る
  apiKey: env.VITE_FIREBASE_API_KEY,
  projectId,
  appId: env.VITE_FIREBASE_APP_ID,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  // iPhone のホーム画面から起動したときもログインできるよう、公開先と同じドメインにする
  authDomain: env.DEV ? `${projectId}.firebaseapp.com` : location.host,
})

export const auth = getAuth(app)
/** 圏外でも読み書きできるよう、端末にも写しを持つ */
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
})

export const watchUser = (fn: (u: User | null) => void) => onAuthStateChanged(auth, fn)
export const signIn = () => {
  const p = new GoogleAuthProvider()
  // 開発中は localhost と authDomain が違い、redirect が使えない
  return env.DEV ? signInWithPopup(auth, p) : signInWithRedirect(auth, p)
}
/** ログイン画面から戻った直後の失敗を拾う */
export const redirectError = (fn: (e: Error) => void) => void getRedirectResult(auth).catch(fn)
export const leave = () => signOut(auth)
