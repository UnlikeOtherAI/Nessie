import assert from 'node:assert/strict'
import test from 'node:test'
import { canPresentNativeChatLocation } from '../src/layouts/admin-shell/native-chat-location'

const location = { pathname: '/channels/room/threads/thread', search: '', hash: '' }
const native = (changes: Partial<typeof location> & { state?: unknown } = {},
  action = 'PUSH', previousWebPath: string | null = null) =>
  canPresentNativeChatLocation(
    changes.pathname ?? location.pathname, { ...location, ...changes }, action, previousWebPath,
  )

test('the iPhone preview admits plain chat navigation and leaves compose and arrival intents to web chat', () => {
  assert.equal(native(), true)
  assert.equal(native({ pathname: '/channels/new' }), false)
  assert.equal(native({ search: '?message=older-message' }), false)
  assert.equal(native({ search: '?messageId=alert-reply' }), false)
  assert.equal(native({ pathname: '/unread-messages', search: '?channelId=room' }), false)
  assert.equal(native({ search: '?tab=conversations' }), false)
  assert.equal(native({ hash: '#message' }), false)
  assert.equal(native({ state: { highlightMessageId: 'message' } }), false)
  assert.equal(native({ state: { highlightCallId: 'call' } }), false)
  assert.equal(native({ state: { focusComposer: true } }), false)
  assert.equal(native({ state: { interfaceChatPresenter: 'web' } }), false)
})

test('consuming a one-shot intent keeps its web screen until the next person-requested navigation', () => {
  assert.equal(native({}, 'REPLACE', location.pathname), false)
  assert.equal(native({}, 'REPLACE', '/threads'), true)
  assert.equal(native({}, 'PUSH', location.pathname), true)
  assert.equal(native({}, 'POP', location.pathname), true)
})
