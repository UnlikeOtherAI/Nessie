import assert from 'node:assert/strict'
import test from 'node:test'

import { shouldSuppressMessageBanner } from '../src/facades/notifications/useMessageNotifications.js'

// Decision 6 (docs/plans/2026-11-16-unread-alerts-followups.md): the open app
// keeps the server's push rule — a muted room is quiet, mention or not.
test('a muted room raises no banner, wherever the reader is looking', () => {
  assert.equal(shouldSuppressMessageBanner({
    activeThreadId: 'thread-a',
    foreground: false,
    muted: true,
    threadId: 'thread-b',
  }), true)
  assert.equal(shouldSuppressMessageBanner({
    activeThreadId: 'thread-a',
    foreground: true,
    muted: true,
    threadId: 'thread-b',
  }), true)
  // Unmuted, or a room the list does not know yet, still rings.
  assert.equal(shouldSuppressMessageBanner({
    activeThreadId: 'thread-a',
    foreground: true,
    muted: false,
    threadId: 'thread-b',
  }), false)
  assert.equal(shouldSuppressMessageBanner({
    foreground: false,
    threadId: 'thread-b',
  }), false)
})
