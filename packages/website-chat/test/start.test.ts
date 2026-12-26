import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { WebsiteChatConversation, WebsiteChatStartInput } from '@nessie/schemas'
import { createMemory } from '../src/widget/memory.js'
import { startConversationWithRecovery } from '../src/widget/start.js'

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

const makeConversation = (conversationId: string, visitorToken: string): WebsiteChatConversation => ({
  conversationId,
  visitorToken,
  handling: 'waiting',
  state: 'open',
  cursor: '1.waiting.open',
  messages: [{ id: 'm1', author: 'visitor', authorName: null, text: 'Hello', at: '2026-12-26T10:00:00.000Z' }],
})

const BASE_INPUT: Omit<WebsiteChatStartInput, 'visitorId'> = {
  pageUrl: 'https://example.test/pricing',
  language: 'en',
  message: 'Hello there',
  name: 'Ada',
  email: 'ada@example.test',
}

describe('starting a conversation with lost-start recovery', () => {
  it('uses the remembered visitor id without rotating on a normal start', async () => {
    const store = storage()
    const memory = createMemory(store, 'wc_k')
    memory.save({ visitorId: 'visitor-original' })
    const seen: WebsiteChatStartInput[] = []
    const expected = makeConversation('conv-1', 'tok-1')

    const result = await startConversationWithRecovery(
      {
        start: async (input) => {
          seen.push(input)
          return expected
        },
      },
      memory,
      BASE_INPUT,
    )

    assert.deepEqual(result, expected)
    assert.equal(seen.length, 1)
    assert.equal(seen[0]?.visitorId, 'visitor-original')
    assert.equal(memory.read().visitorId, 'visitor-original')
  })

  it('rotates to a fresh visitor id and retries once when an earlier start response was lost', async () => {
    const store = storage()
    const memory = createMemory(store, 'wc_k')
    memory.save({
      visitorId: 'visitor-orphaned',
      name: 'Ada',
      email: 'ada@example.test',
      consentAcceptedAt: '2026-12-26T09:00:00.000Z',
      consentText: 'I agree.',
    })
    const seen: WebsiteChatStartInput[] = []
    const recovered = makeConversation('conv-2', 'tok-2')

    const result = await startConversationWithRecovery(
      {
        start: async (input) => {
          seen.push(input)
          if (input.visitorId === 'visitor-orphaned') {
            throw new Error('VISITOR_TOKEN_INVALID')
          }
          return recovered
        },
      },
      memory,
      BASE_INPUT,
    )

    assert.deepEqual(result, recovered)
    assert.equal(seen.length, 2)
    assert.equal(seen[0]?.visitorId, 'visitor-orphaned')
    assert.notEqual(seen[1]?.visitorId, 'visitor-orphaned')
    assert.match(seen[1]!.visitorId, /^[0-9a-f]{32}$/)
    assert.equal(seen[1]?.message, BASE_INPUT.message)
    assert.equal(seen[1]?.email, BASE_INPUT.email)

    const persisted = createMemory(store, 'wc_k').read()
    assert.equal(persisted.visitorId, seen[1]?.visitorId)
    assert.equal(persisted.name, 'Ada')
    assert.equal(persisted.email, 'ada@example.test')
    assert.equal(persisted.consentAcceptedAt, '2026-12-26T09:00:00.000Z')
    assert.equal(persisted.consentText, 'I agree.')
  })

  it('stops after one retry if the rotated visitor id is also refused', async () => {
    const memory = createMemory(storage(), 'wc_k')
    memory.save({ visitorId: 'visitor-orphaned' })
    const seen: string[] = []

    await assert.rejects(
      startConversationWithRecovery(
        {
          start: async (input) => {
            seen.push(input.visitorId)
            throw new Error('VISITOR_TOKEN_INVALID')
          },
        },
        memory,
        BASE_INPUT,
      ),
      (error: unknown) => error instanceof Error && error.message === 'VISITOR_TOKEN_INVALID',
    )

    assert.equal(seen.length, 2)
    assert.equal(seen[0], 'visitor-orphaned')
    assert.notEqual(seen[1], 'visitor-orphaned')
  })

  it('does not rotate the visitor id or retry on unrelated errors', async () => {
    for (const error of [
      new Error('CONSENT_CHANGED'),
      new Error('WIDGET_TURNED_OFF'),
      new Error('HTTP_503'),
      new TypeError('Failed to fetch'),
    ]) {
      const memory = createMemory(storage(), 'wc_k')
      memory.save({ visitorId: 'visitor-keep' })
      let attempts = 0

      await assert.rejects(
        startConversationWithRecovery(
          {
            start: async () => {
              attempts += 1
              throw error
            },
          },
          memory,
          BASE_INPUT,
        ),
        (caught: unknown) => caught === error,
      )

      assert.equal(attempts, 1)
      assert.equal(memory.read().visitorId, 'visitor-keep')
    }
  })

  it('does not rotate or retry if the widget was destroyed while start was in flight', async () => {
    const memory = createMemory(storage(), 'wc_k')
    memory.save({ visitorId: 'visitor-destroyed' })
    let destroyed = false
    let attempts = 0

    await assert.rejects(
      startConversationWithRecovery(
        {
          start: async () => {
            attempts += 1
            destroyed = true
            throw new Error('VISITOR_TOKEN_INVALID')
          },
        },
        memory,
        BASE_INPUT,
        () => destroyed,
      ),
      (error: unknown) => error instanceof Error && error.message === 'VISITOR_TOKEN_INVALID',
    )

    assert.equal(attempts, 1)
    assert.equal(memory.read().visitorId, 'visitor-destroyed')
  })
})
