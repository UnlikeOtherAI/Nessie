import assert from 'node:assert/strict'
import test from 'node:test'

import {
  claimMessageNotification,
  isMessageCreatedEvent,
  refreshesChannelCounts,
  shouldSuppressMessageBanner,
} from '../src/facades/notifications/useMessageNotifications.js'

test('suppresses an in-app banner only for the exact focused conversation', () => {
  assert.equal(shouldSuppressMessageBanner({
    activeThreadId: 'thread-a',
    activeRootMessageId: 'root-a',
    foreground: true,
    rootMessageId: 'root-a',
    threadId: 'thread-a',
  }), true)
})

test('keeps an in-app banner for another thread or an unfocused window', () => {
  assert.equal(shouldSuppressMessageBanner({
    activeThreadId: 'thread-a',
    activeRootMessageId: 'root-a',
    foreground: true,
    rootMessageId: 'root-b',
    threadId: 'thread-a',
  }), false)
  assert.equal(shouldSuppressMessageBanner({
    activeThreadId: 'thread-a',
    activeRootMessageId: 'root-a',
    foreground: true,
    threadId: 'thread-b',
  }), false)
  assert.equal(shouldSuppressMessageBanner({
    activeThreadId: 'thread-a',
    activeRootMessageId: 'root-a',
    foreground: false,
    rootMessageId: 'root-a',
    threadId: 'thread-a',
  }), false)
})

test('recognizes agent reply events as newly created messages for banners', () => {
  assert.equal(isMessageCreatedEvent('message.new'), true)
  assert.equal(isMessageCreatedEvent('message.reply'), true)
  assert.equal(isMessageCreatedEvent('message.reply.meta'), false)
})

test('claims each realtime message before asynchronous notification work begins', () => {
  const claimed = new Set<string>()

  assert.equal(claimMessageNotification(claimed, 'message-a'), true)
  assert.equal(claimMessageNotification(claimed, 'message-a'), false)
  assert.equal(claimMessageNotification(claimed, 'message-b'), true)
})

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

test('a deleted message refreshes the counts; an edit does not', () => {
  assert.equal(refreshesChannelCounts('message.deleted'), true)
  assert.equal(refreshesChannelCounts('message.new'), true)
  assert.equal(refreshesChannelCounts('message.reply'), true)
  assert.equal(refreshesChannelCounts('message.updated'), false)
  assert.equal(refreshesChannelCounts('message.reply.meta'), false)
  // A deletion is never announced as a new message.
  assert.equal(isMessageCreatedEvent('message.deleted'), false)
})
