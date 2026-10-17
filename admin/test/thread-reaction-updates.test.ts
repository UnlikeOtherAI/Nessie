import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { applyThreadReaction } from '../src/facades/threads/reaction-updates'
import { threadKeys } from '../src/facades/threads/keys'
import type { ThreadMessagePages } from '../src/facades/threads/queries'
import type { ThreadMessageRecord } from '../src/lib/api-client'

const agentId = '50000000-0000-4000-8000-000000000001'
const principal = '50000000-0000-4000-8000-000000000002'
const createdAt = '2026-09-27T11:55:32.406Z'
const message: ThreadMessageRecord = {
  id: '50000000-0000-4000-8000-000000000003', threadId: 'thread', role: 'user', content: 'try again', createdAt,
}
const reactionId = (index: number): string =>
  `50000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`
const reaction = {
  id: reactionId(0), messageId: message.id, agentId, onBehalfOfUserId: principal, emoji: '👀', createdAt,
}
const event = (operation: 'upsert' | 'remove', row = reaction) => ({
  agentId, messageId: row.messageId, emoji: row.emoji, mutation: { operation, reaction: row },
})
// The restart is deferred to the end of the burst of events, then reads.
const afterRestart = () => new Promise<void>((resolve) => setTimeout(resolve, 20))
const page = (rows: ThreadMessageRecord[]): ThreadMessagePages => ({
  pages: [{ data: rows, meta: { hasMore: true, nextCursor: 'older', prevCursor: null } }], pageParams: [undefined],
})

test('reactions patch all message surfaces, preserving principals, unrelated rows and cursors', async () => {
  const client = new QueryClient()
  const other = { ...reaction, id: reactionId(1), onBehalfOfUserId: agentId }
  const rows = [{ ...message, reactions: [other] }, { ...message, id: 'elsewhere' }]
  const keys = [threadKeys.messages('thread'), threadKeys.repliesOf('thread', 'root')]
  for (const key of keys) client.setQueryData(key, page(rows))
  client.setQueryData(threadKeys.message('thread', message.id), { message: rows[0] })
  await applyThreadReaction(client, 'thread', event('upsert'))
  await applyThreadReaction(client, 'thread', event('upsert'))
  for (const key of keys) {
    const cached = client.getQueryData<ThreadMessagePages>(key)!
    assert.deepEqual(cached.pages[0]!.data[0]!.reactions, [other, reaction])
    assert.equal(cached.pages[0]!.data[1], rows[1])
    assert.deepEqual(cached.pages[0]!.meta, { hasMore: true, nextCursor: 'older', prevCursor: null })
  }
  await applyThreadReaction(client, 'thread', event('remove'))
  const detail = client.getQueryData<{ message: ThreadMessageRecord }>(threadKeys.message('thread', message.id))!
  assert.deepEqual(detail.message.reactions, [other], 'one PA principal never removes another')
  client.clear()
})

test('withheld messages stay withheld, and an event creates no message or detail placeholder', async () => {
  const client = new QueryClient()
  const restricted = { ...message, restricted: true as const, content: '', reactions: [] }
  client.setQueryData(threadKeys.messages('thread'), page([restricted]))
  await applyThreadReaction(client, 'thread', event('upsert'))
  assert.equal(client.getQueryData<ThreadMessagePages>(threadKeys.messages('thread'))!.pages[0]!.data[0], restricted)
  assert.equal(client.getQueryData(threadKeys.message('thread', message.id)), undefined)
  await applyThreadReaction(client, 'elsewhere', event('upsert'))
  assert.equal(client.getQueryData(threadKeys.messages('elsewhere')), undefined)
  client.clear()
})

test('a delayed pre-event read cannot erase eyes; an ended session cannot patch a new cache', async () => {
  const client = new QueryClient()
  const key = threadKeys.messages('thread')
  client.setQueryData(key, page([message]))
  const read = Promise.withResolvers<ThreadMessagePages>()
  const pending = client.fetchQuery({ queryKey: key, queryFn: () => read.promise }).catch(() => undefined)
  await applyThreadReaction(client, 'thread', event('upsert'))
  read.resolve(page([message]))
  await pending
  assert.deepEqual(client.getQueryData<ThreadMessagePages>(key)!.pages[0]!.data[0]!.reactions, [reaction])
  await applyThreadReaction(client, 'thread', event('remove'), () => false)
  assert.deepEqual(client.getQueryData<ThreadMessagePages>(key)!.pages[0]!.data[0]!.reactions, [reaction])
  client.clear()
})

test('a reaction restarts the cancelled post-send read when the new message is not cached yet', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const key = threadKeys.messages('thread')
  const older = { ...message, id: 'older' }
  client.setQueryData(key, page([older]))
  const delayed = Promise.withResolvers<ThreadMessagePages>()
  let reads = 0
  const observer = new QueryObserver(client, { queryKey: key, queryFn: () => {
    reads += 1
    return reads === 1 ? delayed.promise : Promise.resolve(page([older, { ...message, reactions: [reaction] }]))
  } })
  const unsubscribe = observer.subscribe(() => {})
  try {
    await applyThreadReaction(client, 'thread', event('upsert'))
    delayed.resolve(page([older, message]))
    await afterRestart()
    assert.equal(reads, 2, 'the cancelled fetch must be replaced even with older cached pages')
    assert.deepEqual(client.getQueryData<ThreadMessagePages>(key)?.pages[0]?.data,
      [older, { ...message, reactions: [reaction] }])
  } finally {
    unsubscribe()
    client.clear()
  }
})

test('a replayed burst of reactions lets the first read land and restarts nothing', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const key = threadKeys.messages('thread')
  const first = Promise.withResolvers<ThreadMessagePages>()
  let reads = 0
  const observer = new QueryObserver(client, { queryKey: key, queryFn: () => {
    reads += 1
    return first.promise
  } })
  const unsubscribe = observer.subscribe(() => {})
  try {
    // The stream applies its replayed backlog in order, one after another.
    let applied = Promise.resolve()
    for (let index = 0; index < 50; index += 1) {
      const row = { ...reaction, id: reactionId(index + 2) }
      applied = applied.then(() => applyThreadReaction(client, 'thread', event(index % 2 ? 'remove' : 'upsert', row)))
    }
    await afterRestart()
    assert.equal(reads, 1, 'the first read is never cancelled and restarted per event')
    assert.equal(observer.getCurrentResult().isLoading, true, 'the feed keeps its one read in flight')
    first.resolve(page([{ ...message, reactions: [reaction] }]))
    await applied
    await afterRestart()
    assert.equal(reads, 1, 'a page that holds the message needs no second read')
    assert.deepEqual(
      client.getQueryData<ThreadMessagePages>(key)!.pages[0]!.data[0]!.reactions!.map((entry) => entry.id),
      [reaction.id, ...Array.from({ length: 25 }, (_, index) => reactionId(index * 2 + 2))],
    )
  } finally {
    unsubscribe()
    client.clear()
  }
})

test('reactions on messages outside the cached page restart its read once per burst', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const key = threadKeys.messages('thread')
  let reads = 0
  const observer = new QueryObserver(client, { queryKey: key, staleTime: Infinity, queryFn: () => {
    reads += 1
    return Promise.resolve(page([message]))
  } })
  const unsubscribe = observer.subscribe(() => {})
  try {
    await afterRestart()
    assert.equal(reads, 1)
    for (let index = 0; index < 20; index += 1) {
      await applyThreadReaction(client, 'thread', event('upsert', { ...reaction, messageId: reactionId(index + 100) }))
    }
    await afterRestart()
    assert.equal(reads, 2)
  } finally {
    unsubscribe()
    client.clear()
  }
})
