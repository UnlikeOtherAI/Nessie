import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { invalidateThreadReadProjections } from '../src/facades/threads/read-invalidation.js'
import { agentKeys } from '../src/facades/agents/keys.js'
import { channelKeys } from '../src/facades/channels/keys.js'
import { threadKeys } from '../src/facades/threads/keys.js'

test('acknowledgements refresh every unread doorway without invalidating unrelated thread history', () => {
  const client = new QueryClient()
  const keys = [
    channelKeys.all,
    channelKeys.inboxUnread,
    channelKeys.inboxThreads(),
    channelKeys.detail('channel'),
    threadKeys.unreadMessages,
    threadKeys.conversation('thread'),
    threadKeys.messages('thread'),
    threadKeys.message('thread', 'root'),
    agentKeys.conversations('agent'),
    agentKeys.roomConversations('agent', 'room', 15),
  ]
  const untouched = [
    threadKeys.messages('other'), agentKeys.all, agentKeys.suggestions('agent', 'room'),
    channelKeys.locked, channelKeys.files('channel'), channelKeys.webhooks('channel'),
    channelKeys.messageSearch('channel', 'search'),
  ]
  for (const key of [...keys, ...untouched]) client.setQueryData(key, {})
  invalidateThreadReadProjections(client, 'thread', 'root')
  for (const key of keys) assert.equal(client.getQueryState(key)?.isInvalidated, true, JSON.stringify(key))
  for (const key of untouched) assert.equal(client.getQueryState(key)?.isInvalidated, false, JSON.stringify(key))
  client.clear()
})

test('acknowledgements and live read receipts share one follow-up per active projection', async () => {
  const client = new QueryClient()
  const keys = [
    channelKeys.all, threadKeys.unreadMessages, threadKeys.conversation('one'),
    threadKeys.messages('one'), agentKeys.roomConversations('agent', 'room', 15),
  ]
  const counts = keys.map(() => 0)
  const pending: (() => void)[] = []
  const close = keys.map((queryKey, index) => {
    client.setQueryData(queryKey, 0)
    return new QueryObserver(client, {
      queryKey,
      staleTime: Infinity,
      queryFn: async () => {
        const revision = ++counts[index]
        await new Promise<void>((resolve) => pending.push(resolve))
        return revision
      },
    }).subscribe(() => undefined)
  })
  const settle = async () => {
    for (const resolve of pending.splice(0)) resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  try {
    for (let index = 0; index < 25; index++) {
      invalidateThreadReadProjections(client, index === 10 ? undefined : 'one')
    }
    assert.deepEqual(counts, keys.map(() => 1))
    await settle()
    assert.deepEqual(counts, keys.map(() => 2))
    await settle()
    assert.deepEqual(keys.map(key => client.getQueryData(key)), keys.map(() => 2))
    assert.equal(pending.length, 0)
  } finally {
    for (const unsubscribe of close) unsubscribe()
    client.clear()
  }
})
