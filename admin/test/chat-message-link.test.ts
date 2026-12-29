import assert from 'node:assert/strict'
import test from 'node:test'
import {
  conversationMessageRoute, conversationPaneRoutes,
} from '../src/components/features/channels/conversation-route-base'
import { chatMessageEntryPath, readChatMessageTarget } from '../src/lib/chat-message-link'
import type { ChannelRecord } from '../src/lib/api-client'

test('closing replies preserves a named conversation and each integrated owner', () => {
  const room = { id: 'c', projectId: 'p', defaultThreadId: 'general' } as ChannelRecord
  const close = (thread: string, channel = room, base = '/channels') =>
    conversationPaneRoutes(base, channel.id, channel, thread).conversation
  assert.equal(close('general'), '/channels/c')
  assert.equal(close('other'), '/channels/c/threads/other')
  assert.equal(close('other', room, '/family/chat'), '/family/chat/c')
  assert.equal(close('other', { ...room, dashboardId: 'd' }), '/projects/p/dashboards/d/designer')
  assert.equal(close('general', { ...room, scope: 'clients', clientsEndpointId: 'a' }),
    '/comms/accounts/a/activity/threads/general')
})

test('a channel search hit and its copied link use the owning conversation and root', () => {
  const message = { id: 'hit', threadId: 'other' }
  const reply = { ...message, rootMessageId: 'root' }
  const room = { id: 'c', projectId: 'p' } as ChannelRecord
  assert.equal(conversationMessageRoute('/channels', room.id, room, message), '/channels/c/threads/other?message=hit')
  assert.equal(conversationMessageRoute('/channels', room.id, room, reply),
    '/channels/c/threads/other/replies/root?message=hit')
  assert.equal(conversationMessageRoute('/family/chat', room.id, room, message), '/family/chat/c?message=hit')
  assert.equal(conversationMessageRoute('/family/chat', room.id, room, reply),
    '/family/chat/c/threads/other/replies/root?message=hit')
  assert.equal(conversationMessageRoute('/channels', room.id, { ...room, dashboardId: 'd' }, reply),
    '/projects/p/dashboards/d/designer/replies/root?message=hit')
  assert.equal(conversationMessageRoute('/channels', room.id,
    { ...room, scope: 'clients', clientsEndpointId: 'a' }, reply),
    '/comms/accounts/a/activity/threads/other/replies/root?message=hit')
})

test('a copied message keeps its team and exact nested reply across repeated opens', () => {
  for (const route of ['/family/chat/c?message=m', '/family/chat/c/threads/t/replies/root?message=m']) {
    const target = { organizationId: 'org', teamId: 'team', route }
    const url = new URL(chatMessageEntryPath(target), 'https://example.test')
    assert.deepEqual(readChatMessageTarget(url.search), target)
  }
  for (const owner of ['/channels/c/threads/t',
    '/projects/p/dashboards/d/designer', '/comms/accounts/a/activity/threads/t']) {
    for (const pane of ['', '/replies/root']) {
      const target = { organizationId: 'org', teamId: 'team', route: owner + pane + '?message=m' }
      const url = new URL(chatMessageEntryPath(target), 'https://example.test')
      assert.deepEqual(readChatMessageTarget(url.search), target)
      assert.deepEqual(readChatMessageTarget(new URL(url.href).search), target)
    }
  }
})

test('a message link cannot supply an arbitrary landing page or an ambiguous team', () => {
  for (const route of ['//example.test', '/channels/c/threads/t?message=m&next=/admin', '/admin']) {
    assert.equal(readChatMessageTarget(new URLSearchParams({ org: 'o', team: 't', chat: route }).toString()), null)
  }
  assert.equal(readChatMessageTarget('team=t&team=other&org=o&chat=/channels/c/threads/t?message=m'), null)
})
