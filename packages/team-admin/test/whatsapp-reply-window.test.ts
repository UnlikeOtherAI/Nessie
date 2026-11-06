import assert from 'node:assert/strict'
import test from 'node:test'
import { commsReplyWindow, commsReplyLimit, commsReplyLength } from '../src/comms-reply-window.js'

test('WhatsApp free text closes at 24 hours for people and agents, regardless of Human Agent permission', () => {
  const lastInboundAt = new Date('2026-11-06T00:00:00Z')
  const closesAt = new Date('2026-11-07T00:00:00Z')
  for (const author of ['person', 'agent'] as const) {
    for (const humanAgentTag of [true, false]) {
      const input = { provider: 'whatsapp' as const, lastInboundAt, author, humanAgentTag }
      assert.deepEqual(commsReplyWindow({ ...input, now: new Date(closesAt.getTime() - 1) }),
        { state: 'open', closesAt: closesAt.toISOString(), extended: false })
      assert.deepEqual(commsReplyWindow({ ...input, now: closesAt }),
        { state: 'closed', closesAt: closesAt.toISOString(), extended: false })
      assert.deepEqual(commsReplyWindow({ ...input, lastInboundAt: null, now: closesAt }),
        { state: 'closed', closesAt: null, extended: false })
    }
  }
  assert.deepEqual(commsReplyLimit('whatsapp'), { max: 1600, unit: 'characters' })
  assert.equal(commsReplyLength('whatsapp', 'Ahoj 👋'), 6)
})
