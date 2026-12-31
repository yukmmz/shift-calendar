// 他人のデータを読み書きできないことの確認。npm run test:rules で動かす（Java が必要）
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc } from 'firebase/firestore'

let env
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-shift-calendar',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  })
  await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'users/alice/days/2027-01-01'), { memo: 'x' }))
})
after(() => env.cleanup())

const P = 'users/alice/days/2027-01-01'
test('本人は読み書きできる', async () => {
  const db = env.authenticatedContext('alice').firestore()
  await assertSucceeds(getDoc(doc(db, P)))
  await assertSucceeds(setDoc(doc(db, P), { memo: 'y' }))
  await assertSucceeds(getDocs(collection(db, 'users/alice/days')))
})
for (const [who, ctx] of [
  ['他人', () => env.authenticatedContext('bob')],
  ['未ログイン', () => env.unauthenticatedContext()],
]) {
  test(`${who}は読み書きも一覧も削除もできない`, async () => {
    const db = ctx().firestore()
    await assertFails(getDoc(doc(db, P)))
    await assertFails(getDocs(collection(db, 'users/alice/days')))
    await assertFails(setDoc(doc(db, P), { memo: 'z' }))
    await assertFails(deleteDoc(doc(db, P)))
  })
}
test('users の外には本人でも書けない', async () => {
  const db = env.authenticatedContext('alice').firestore()
  await assertFails(setDoc(doc(db, 'other/x'), { a: 1 }))
})
