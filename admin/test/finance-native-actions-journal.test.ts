import test from 'node:test'
import assert from 'node:assert/strict'
import { makeNativeActionsData, makeNativeActionReview, nativeActionId, nativeFixtureReceipt }
  from '../e2e/finance-native-actions/data'
import { buildNativeActionCommand, emptyNativeActionBuffer } from '../src/facades/finance-native-actions/model'
import { readNativeActionJournal, writeNativeActionJournal } from '../src/facades/finance-native-actions/journal'

const withStorage = async (run: (store: Map<string, string>, disableLock: () => void) => Promise<void>) => {
  const previous = new Map(['window', 'navigator'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const store = new Map<string, string>(); let tail = Promise.resolve(); let locks = true
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value),
  } } })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get locks() {
    return locks ? { request: (_key: string, _options: unknown, work: () => void) => {
      const result = tail.then(work); tail = result.catch(() => undefined); return result
    } } : undefined
  } } })
  try { await run(store, () => { locks = false }) }
  finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}
const attempt = (n = 20) => {
  const f = makeNativeActionsData()
  const buffer = { ...emptyNativeActionBuffer('invoice', f.invoice.ledgerId, nativeActionId(8)), fields: f.fields }
  return { reviewed: makeNativeActionReview(f.invoice, buildNativeActionCommand(f.invoice, buffer, nativeActionId(n))),
    receipt: null }
}
test('competing browser attempts cannot overwrite the first durable attempt', async () => withStorage(async () => {
  const results = await Promise.allSettled([writeNativeActionJournal('journal', attempt()),
    writeNativeActionJournal('journal', attempt(21))])
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1)
  assert.equal(readNativeActionJournal('journal').active?.reviewed.command.key, nativeActionId(20))
}))
test('receipt update is monotone and a completed attempt is retained when retired', async () => withStorage(async () => {
  const original = attempt(); await writeNativeActionJournal('journal', original)
  const accepted = { ...original, receipt: nativeFixtureReceipt(original.reviewed) }
  await writeNativeActionJournal('journal', accepted)
  await assert.rejects(writeNativeActionJournal('journal', original))
  await writeNativeActionJournal('journal', accepted, true)
  const journal = readNativeActionJournal('journal')
  assert.equal(journal.active, null); assert.deepEqual(journal.history, [accepted])
  await assert.rejects(writeNativeActionJournal('journal', original))
}))
test('missing storage serialization refuses before writing instead of weakening the fence', async () =>
  withStorage(async (store, disableLock) => {
    disableLock(); await assert.rejects(writeNativeActionJournal('journal', attempt()))
    assert.equal(store.size, 0)
  }))
test('unreadable journal and failed history are preserved', async () => withStorage(async store => {
  store.set('journal', '{broken')
  assert.throws(() => readNativeActionJournal('journal'))
  await assert.rejects(writeNativeActionJournal('journal', attempt()))
  assert.equal(store.get('journal'), '{broken')
}))
