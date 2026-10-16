import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { invalidateThreadReadProjections } from '../src/facades/threads/read-invalidation.js'
import { agentKeys } from '../src/facades/agents/keys.js'
import { channelKeys } from '../src/facades/channels/keys.js'
import { threadKeys } from '../src/facades/threads/keys.js'

test('acknowledgements refresh every unread doorway without invalidating unrelated thread history', () => {
  const client = new QueryClient()
  const keys = [
    channelKeys.all,
    threadKeys.unreadDirectMessages,
    threadKeys.unreadDirectMessageSummary,
    threadKeys.activitySummary,
    threadKeys.conversation('thread'),
    threadKeys.messages('thread'),
    threadKeys.message('thread', 'root'),
    agentKeys.conversations('agent'),
    agentKeys.roomConversations('agent', 'room', 15),
  ]
  for (const key of [...keys, threadKeys.messages('other'), agentKeys.all, agentKeys.suggestions('agent', 'room')]) client.setQueryData(key, {})
  invalidateThreadReadProjections(client, 'thread', 'root')
  for (const key of keys) assert.equal(client.getQueryState(key)?.isInvalidated, true, JSON.stringify(key))
  assert.equal(client.getQueryState(threadKeys.messages('other'))?.isInvalidated, false)
  assert.equal(client.getQueryState(agentKeys.all)?.isInvalidated, false)
  assert.equal(client.getQueryState(agentKeys.suggestions('agent', 'room'))?.isInvalidated, false)
  client.clear()
})
