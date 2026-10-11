import assert from 'node:assert/strict'
import test from 'node:test'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'

const alert = {
  kind: 'mention', channelId: 'room', threadId: 'conversation', messageId: 'reply', rootMessageId: 'root',
} as UserAlertRecord

test('mention links retain the exact reply as well as its conversation root', () => {
  assert.deepEqual(getAlertLink(alert), {
    to: '/channels/room/threads/conversation/replies/root?messageId=reply',
  })
})

test('top-level and announcement alerts highlight their own message on cold arrival', () => {
  for (const isAnnouncement of [false, true]) {
    assert.deepEqual(getAlertLink({ ...alert, isAnnouncement, messageId: 'root' }), {
      to: '/channels/room/threads/conversation/replies/root?messageId=root',
    })
  }
})
