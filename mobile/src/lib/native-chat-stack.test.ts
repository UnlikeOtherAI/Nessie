import assert from 'node:assert/strict'
import test from 'node:test'
import { admitChatPage } from './native-chat-stack'

test('Android pops back to the same Fragment after the web ledger issues a replacement key and grant', () => {
  const room = { key: 'room', address: '/channels/room', parent: '/channels' }
  const search = { key: 'search', address: '/channels/room/search', parent: room.address }
  const initial = admitChatPage([], room, 'first')
  const pushed = admitChatPage(initial, search, 'second')
  assert.deepEqual(pushed.map(page => page.key), ['room', 'search'])
  const returned = admitChatPage(pushed, { ...room, key: 'replacement' }, 'renewed')
  assert.deepEqual(returned, [{ key: room.key, address: room.address, api: 'renewed' }])
  assert.equal(admitChatPage(returned, room, 'renewed'), returned)
  assert.deepEqual(admitChatPage(pushed, { key: 'inbox', address: '/threads', parent: '/channels' }, 'third')
    .map(page => page.key), ['inbox'])
})
