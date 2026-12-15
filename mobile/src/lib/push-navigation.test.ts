import assert from 'node:assert/strict'
import test from 'node:test'

import { internalAdminPath, isAdminBridgeSender } from './admin-url'
import { pathFromPushData } from './push-navigation'

test('uses the server supplied exact conversation path for a notification', () => {
  const path = pathFromPushData({
    channelId: 'channel-a',
    messageId: 'message-a',
    rootMessageId: 'root-a',
    threadId: 'thread-a',
    url: '/channels/channel-a/threads/thread-a/replies/root-a',
  })

  assert.equal(path, '/channels/channel-a/threads/thread-a/replies/root-a')
})

test('rejects paths that could be interpreted as another origin', () => {
  for (const url of ['https://other.test', '//other.test', '/\\other.test', '/\t/other.test', '/..//other.test']) {
    assert.equal(internalAdminPath(url), null)
    assert.equal(pathFromPushData({ url }), null)
  }
  const path = '/channels/a?redirect=https%3A%2F%2Fexample.test#message'
  assert.equal(internalAdminPath(path), path)
})

test('accepts bridge senders only from the configured admin origin', () => {
  const admin = 'https://app.nessie.test'
  assert.equal(isAdminBridgeSender(`${admin}/login`, admin, false), true)
  assert.equal(isAdminBridgeSender(admin, admin, true), true)
  assert.equal(isAdminBridgeSender(`${admin}/login`, admin, true), false)
  for (const sender of [`${admin}.example.test`, `blob:${admin}/id`, 'http://app.nessie.test', `${admin}:8443`]) {
    assert.equal(isAdminBridgeSender(sender, admin, false), false)
  }
})

test('falls back to a channel path only for legacy notification data', () => {
  assert.equal(
    pathFromPushData({ channelId: 'channel/a', messageId: 'message a' }),
    '/channels/channel%2Fa?messageId=message%20a',
  )
})
