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

  it('rotates the visitor id and clears the conversation while keeping form answers', () => {
    const store = storage()
    const memory = createMemory(store, 'wc_k')
    memory.save({
      visitorId: 'visitor-0001',
      conversationId: 'conv-1',
      visitorToken: 'tok-1',
      name: 'Ada',
      email: 'ada@example.test',
      consentAcceptedAt: '2026-10-19T09:00:00.000Z',
      consentText: 'I agree.',
    })
    const rotated = memory.resetVisitor()
    assert.notEqual(rotated.visitorId, 'visitor-0001')
    assert.match(rotated.visitorId, /^[0-9a-f]{32}$/)
    assert.equal(rotated.conversationId, null)
    assert.equal(rotated.visitorToken, null)
    assert.equal(rotated.name, 'Ada')
    assert.equal(rotated.email, 'ada@example.test')
    assert.equal(rotated.consentAcceptedAt, '2026-10-19T09:00:00.000Z')
    assert.equal(rotated.consentText, 'I agree.')
    assert.deepEqual(createMemory(store, 'wc_k').read(), rotated)
  })
})
