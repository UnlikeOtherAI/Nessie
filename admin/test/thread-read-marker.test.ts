import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isConversationReadReady,
  latestReadableMessageId,
  shouldMarkThreadRead,
} from '../src/components/features/channels/workspace/thread-read-marker.js'

test('reply reads stop at a readable row, even when a deleted root still has replies', () => {
  const root = { id: 'root', role: 'user', deletedAt: 'yesterday' }
  const reply = { id: 'reply', role: 'user' }
  const rows = [root, reply, { ...reply, id: 'other', restricted: true },
    { ...reply, id: 'gone', deletedAt: 'today' }, { id: 'system', role: 'system' }]
  assert.equal(latestReadableMessageId(rows, 'root'), 'reply')
  assert.equal(latestReadableMessageId([root], 'root'), undefined)
  assert.equal(latestReadableMessageId([{ ...root, restricted: true }, reply], 'root'), undefined)
  assert.equal(latestReadableMessageId(rows, 'another-root'), undefined)
  assert.equal(latestReadableMessageId([{ ...reply, rootMessageId: 'root' }], 'reply'), undefined)
})

test('acknowledges a new message only while the Messages surface is visible', () => {
  const input = {
    lastReadMarker: null,
    latestMessageId: 'message-1',
    pendingReadMarker: null,
    threadId: 'thread-1',
  }

  assert.equal(shouldMarkThreadRead({ ...input, enabled: false }), null)
  assert.equal(shouldMarkThreadRead({ ...input, enabled: true }), 'thread-1:message-1')
})

test('does not duplicate a pending or acknowledged read marker', () => {
  const input = {
    enabled: true,
    latestMessageId: 'message-1',
    threadId: 'thread-1',
  }

  assert.equal(shouldMarkThreadRead({ ...input, lastReadMarker: 'thread-1:message-1', pendingReadMarker: null }), null)
  assert.equal(shouldMarkThreadRead({ ...input, lastReadMarker: null, pendingReadMarker: 'thread-1:message-1' }), null)
})

test('waits for a complete reply conversation before marking it read', () => {
  assert.equal(isConversationReadReady({
    isReplyConversation: true,
    messagesArePlaceholder: false,
    rootLoaded: true,
    repliesLoaded: false,
  }), false)
  assert.equal(isConversationReadReady({
    isReplyConversation: true,
    messagesArePlaceholder: false,
    rootLoaded: true,
    repliesLoaded: true,
  }), true)
  assert.equal(isConversationReadReady({
    isReplyConversation: false,
    messagesArePlaceholder: false,
    rootLoaded: false,
    repliesLoaded: false,
  }), true)
})

// Sibling swap: the feed still shows the previous channel's messages while the
// new thread loads, so the newest message id belongs to the wrong thread.
test('never marks read while the messages on screen are the previous thread\'s', () => {
  assert.equal(isConversationReadReady({
    isReplyConversation: false,
    messagesArePlaceholder: true,
    rootLoaded: true,
    repliesLoaded: true,
  }), false)
  assert.equal(isConversationReadReady({
    isReplyConversation: true,
    messagesArePlaceholder: true,
    rootLoaded: true,
    repliesLoaded: true,
  }), false)
})
