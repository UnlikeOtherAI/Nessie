import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createMemory, memoryKey } from '../src/widget/memory.js'

/** A Storage that keeps strings in a map, as a browser's localStorage does. */
const storage = (): Storage => {
  const items = new Map<string, string>()
  return {
    get length() { return items.size },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => { items.delete(key) },
    setItem: (key, value) => { items.set(key, value) },
  }
}

describe('what the browser remembers', () => {
  it('keeps the sentence an agreement was given to beside its time', () => {
    const store = storage()
    createMemory(store, 'wc_k').save({ consentAcceptedAt: '2026-10-19T09:00:00.000Z', consentText: 'I agree.' })
    const read = createMemory(store, 'wc_k').read()
    assert.equal(read.consentAcceptedAt, '2026-10-19T09:00:00.000Z')
    assert.equal(read.consentText, 'I agree.')
  })

  it('reads an agreement remembered before the sentence was kept as having none', () => {
    const store = storage()
    store.setItem(memoryKey('wc_k'), JSON.stringify({ visitorId: 'visitor-0001', consentAcceptedAt: '2026-10-01T09:00:00.000Z' }))
    const read = createMemory(store, 'wc_k').read()
    assert.equal(read.visitorId, 'visitor-0001')
    assert.equal(read.consentText, null)
  })
})

it('retains visitor proof after ending and persists the exact first-start request across tabs and reload', () => {
  const saved = storage(), first = createMemory(saved, 'proof'), second = createMemory(saved, 'proof')
  const proof = first.read()
  assert.equal(second.read().visitorToken, proof.visitorToken)
  const pendingStart = { visitorId: proof.visitorId, visitorToken: proof.visitorToken!,
    clientStartId: '0123456789abcdef', message: 'ahoj', pageUrl: 'https://example.test/', language: 'cs' }
  first.save({ pendingStart })
  assert.deepEqual(createMemory(saved, 'proof').read().pendingStart, pendingStart)
  first.clearConversation()
  assert.equal(createMemory(saved, 'proof').read().visitorToken, proof.visitorToken)
  assert.equal(first.read().pendingStart, null)
})
