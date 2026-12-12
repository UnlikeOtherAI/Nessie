import assert from 'node:assert/strict'
import test from 'node:test'

import { createHeldPolls } from '../src/services/comms/website-chat-public/held-polls.js'

/**
 * How many events waits one replica holds open
 * (docs/plans/2026-10-16-website-chat/api.md → "Public routes"), without a server.
 */

test('a replica holds at most the bound per conversation and per address, and a release frees one', () => {
  const held = createHeldPolls({ perConversation: 2, perAddress: 3 })
  const a1 = held.hold({ conversationId: 'a', ip: '198.51.100.7' })
  const a2 = held.hold({ conversationId: 'a', ip: '198.51.100.7' })
  assert.ok(a1 && a2)
  assert.equal(held.hold({ conversationId: 'a', ip: '192.0.2.1' }), null, 'the conversation is full')
  const b1 = held.hold({ conversationId: 'b', ip: '198.51.100.7' })
  assert.ok(b1)
  assert.equal(held.hold({ conversationId: 'c', ip: '198.51.100.7' }), null, 'the address is full')
  a1()
  a1()
  assert.ok(held.hold({ conversationId: 'c', ip: '198.51.100.7' }), 'one released, once, frees one')
  assert.equal(held.hold({ conversationId: 'd', ip: '198.51.100.7' }), null, 'a second release frees nothing')
})

test('an IPv6 /64 is one address', () => {
  const held = createHeldPolls({ perConversation: 5, perAddress: 1 })
  assert.ok(held.hold({ conversationId: 'a', ip: '2001:db8:1:2::10' }))
  assert.equal(held.hold({ conversationId: 'b', ip: '2001:db8:1:2:ffff::1' }), null)
  assert.ok(held.hold({ conversationId: 'b', ip: '2001:db8:1:3::10' }))
})
