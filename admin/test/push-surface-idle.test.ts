import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isPresenceIdle,
  PRESENCE_IDLE_MS,
} from '../src/bridges/PushSurfacePresenceHeartbeat.js'

// Decision 6 (docs/plans/2026-11-16-unread-alerts-followups.md): a focused
// window nobody has touched for five minutes stops reporting that someone is
// looking at a conversation, so the phone is rung again.

const now = 10_000_000

test('five minutes without input means nobody is at this window', () => {
  assert.equal(PRESENCE_IDLE_MS, 5 * 60_000)
  assert.equal(isPresenceIdle({ lastInputAt: now - PRESENCE_IDLE_MS, native: false, now }), true)
  assert.equal(isPresenceIdle({ lastInputAt: now - 60 * 60_000, native: false, now }), true)
})

test('recent input keeps the surface', () => {
  assert.equal(isPresenceIdle({ lastInputAt: now - PRESENCE_IDLE_MS + 1, native: false, now }), false)
  assert.equal(isPresenceIdle({ lastInputAt: now, native: false, now }), false)
})

test('a native shell reports its own foreground and is never idled here', () => {
  assert.equal(isPresenceIdle({ lastInputAt: now - 60 * 60_000, native: true, now }), false)
})
