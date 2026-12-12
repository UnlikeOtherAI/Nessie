import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { WebsiteChatEvent } from '@nessie/schemas'
import type { WebsiteChatTransport } from '../src/index.js'
import { createPoller, isConversationGone } from '../src/widget/poller.js'

const REF = { conversationId: 'c1', visitorToken: 't1' }
const flush = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve) })

/** A transport whose `events` fails with the given error on every call, counting them. */
const failingTransport = (error: Error): { transport: WebsiteChatTransport; calls: () => number } => {
  let calls = 0
  const unused = () => Promise.reject(new Error('not used'))
  return {
    calls: () => calls,
    transport: {
      config: unused, start: unused, resume: unused, send: unused,
      events: () => {
        calls += 1
        return Promise.reject(error)
      },
    },
  }
}

describe('the poller', () => {
  it('names the two answers that mean the conversation is no longer this browser’s', () => {
    assert.equal(isConversationGone(new Error('VISITOR_TOKEN_INVALID')), true)
    assert.equal(isConversationGone(new Error('NOT_FOUND')), true)
    assert.equal(isConversationGone(new Error('HTTP_503')), false)
    assert.equal(isConversationGone('VISITOR_TOKEN_INVALID'), false)
  })

  for (const code of ['VISITOR_TOKEN_INVALID', 'NOT_FOUND']) {
    it(`stops at once and reports the conversation gone on ${code}, without retrying`, async () => {
      const { transport, calls } = failingTransport(new Error(code))
      let gone = 0
      const errors: unknown[] = []
      const poller = createPoller({
        transport, isOpen: () => true,
        onEvents: (_events: WebsiteChatEvent[]) => undefined,
        onError: (detail) => { errors.push(detail) },
        onGone: () => { gone += 1 },
      })
      poller.watch(REF, null)
      await flush()
      await flush()
      assert.equal(gone, 1)
      assert.equal(calls(), 1)
      assert.deepEqual(errors, [])
      poller.stop()
    })
  }
})
