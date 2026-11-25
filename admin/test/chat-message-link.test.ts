import assert from 'node:assert/strict'
import test from 'node:test'
import { chatMessageEntryPath, readChatMessageTarget } from '../src/lib/chat-message-link'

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
