import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryObserver } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { refreshThreadMessage, runThreadMessageMutation, reconcileThreadMessages } from '../src/facades/threads/message-updates'
import { applyThreadReaction } from '../src/facades/threads/reaction-updates'
import { threadKeys } from '../src/facades/threads/keys'
import { upsertNewestThreadMessage, type ThreadMessagePages } from '../src/facades/threads/queries'
import type { ThreadMessageRecord } from '../src/lib/api-client'
import { api, fixture, identity, message, pages, settled, threadId, tick, uid } from './thread-message-update-fixture'

const deferred = () => Promise.withResolvers<{ message: ThreadMessageRecord }>()
const seed = () => {
  const f = fixture()
  const original = pages(20)
  const target = original.pages.at(-1)!.data[0]!
  const key = threadKeys.messages(threadId)
  f.client.setQueryData(key, original)
  return { ...f, original, target, key }
}
const row = (f: ReturnType<typeof seed>) => f.client.getQueryData<ThreadMessagePages>(f.key)!.pages.at(-1)!.data[0]!

test('a duplicate event burst shares its read and a later event supersedes the captured response once', async () => {
  const f = seed()
  const first = deferred()
  let reads = 0
  const transport = api(async () => ++reads === 1 ? first.promise : { message: { ...f.target, content: 'Current edit' } })
  try {
    const pending = refreshThreadMessage(f.client, transport, threadId, f.target.id)
    await tick()
    const duplicates = Array.from({ length: 20 }, () =>
      refreshThreadMessage(f.client, transport, threadId, f.target.id))
    assert.ok(duplicates.every((request) => request === pending))
    first.resolve({ message: { ...f.target, content: 'Earlier edit' } })
    await Promise.all([pending, ...duplicates])
    assert.equal(reads, 2)
    assert.equal(row(f).content, 'Current edit')
    assert.deepEqual(f.client.getQueryData<ThreadMessagePages>(f.key)!.pageParams, f.original.pageParams)
  } finally { f.close() }
})

test('a late pre-edit read waits for the newer local mutation and cannot overwrite it', async () => {
  const f = seed()
  const old = deferred()
  const write = Promise.withResolvers<void>()
  let reads = 0
  const transport = api(async () => ++reads === 1 ? old.promise : { message: { ...f.target, content: 'Committed edit' } })
  try {
    const pending = refreshThreadMessage(f.client, transport, threadId, f.target.id)
    await tick()
    const mutation = runThreadMessageMutation(f.client, threadId, f.target.id, () => write.promise)
    old.resolve({ message: f.target })
    await tick()
    assert.equal(reads, 1, 'the next read cannot precede the committing write')
    write.resolve()
    await mutation
    await pending
    assert.equal(reads, 2)
    assert.equal(row(f).content, 'Committed edit')
  } finally { f.close() }
})

test('cancelling an older history fetch preserves a newly accepted send and all loaded boundaries', async () => {
  const f = seed()
  const delayed = Promise.withResolvers<ThreadMessagePages>()
  const fetching = f.client.fetchQuery({ queryKey: f.key, queryFn: () => delayed.promise }).catch(() => undefined)
  const accepted = message(99, { content: 'Accepted optimistic send' })
  f.client.setQueryData<ThreadMessagePages>(f.key, (current) => upsertNewestThreadMessage(current, accepted))
  try {
    await refreshThreadMessage(f.client, api(async () => ({ message: { ...f.target, content: 'Changed old row' } })),
      threadId, f.target.id)
    delayed.resolve(f.original)
    await fetching
    const current = f.client.getQueryData<ThreadMessagePages>(f.key)!
    assert.ok(current.pages[0]!.data.some((entry) => entry.id === accepted.id))
    assert.equal(current.pages.at(-1)!.data[0]!.content, 'Changed old row')
    assert.deepEqual(current.pageParams, f.original.pageParams)
  } finally { f.close() }
})

test('a delayed initial read remains in flight and is followed by one changed-record read', async () => {
  const f = fixture()
  const first = Promise.withResolvers<ThreadMessagePages>()
  const original = pages(5)
  const target = original.pages.at(-1)!.data[0]!
  let histories = 0
  const observer = new QueryObserver(f.client, { queryKey: threadKeys.messages(threadId), queryFn: () => {
    histories += 1
    return first.promise
  } })
  const unsubscribe = observer.subscribe(() => {})
  let reads = 0
  try {
    const pending = refreshThreadMessage(f.client, api(async () => {
      reads += 1
      return { message: { ...target, content: 'Edited during initial load' } }
    }), threadId, target.id)
    await tick()
    assert.equal(reads, 0)
    assert.equal(observer.getCurrentResult().isLoading, true)
    first.resolve(original)
    await pending
    assert.equal(histories, 1)
    assert.equal(reads, 1)
    const current = f.client.getQueryData<ThreadMessagePages>(threadKeys.messages(threadId))!
    assert.equal(current.pages.at(-1)!.data[0]!.content, 'Edited during initial load')
  } finally { unsubscribe(); f.close() }
})

test('a committed reaction supersedes an older full-message response', async () => {
  const f = seed()
  const first = deferred()
  const reaction = { id: uid(990), messageId: f.target.id, userId: identity.userId,
    emoji: '👍', createdAt: '2026-10-16T12:00:00.000Z' }
  let reads = 0
  try {
    const pending = refreshThreadMessage(f.client, api(async () => ++reads === 1 ? first.promise
      : { message: { ...f.target, content: 'Current body', reactions: [reaction] } }), threadId, f.target.id)
    await tick()
    await applyThreadReaction(f.client, threadId, { messageId: f.target.id, emoji: reaction.emoji,
      userId: identity.userId, mutation: { operation: 'upsert', reaction } })
    first.resolve({ message: f.target })
    await pending
    assert.equal(reads, 2)
    assert.deepEqual(row(f).reactions, [reaction])
  } finally { f.close() }
})

for (const boundary of ['team', 'account', 'origin', 'same-team-return'] as const) {
  test(`a late denial from a retired ${boundary} generation cannot purge current content`, async () => {
    const f = seed()
    const old = deferred()
    try {
      const pending = refreshThreadMessage(f.client, api(() => old.promise), threadId, f.target.id)
      await tick()
      retireTeamContent()
      activateTeamContent({ ...identity, ...(boundary === 'team' ? { teamId: uid(991) }
        : boundary === 'account' ? { userId: uid(992) } : boundary === 'origin' ? { apiOrigin: 'https://other.test' } : {}) })
      const current = { ...f.target, content: 'Newly admitted body' }
      f.client.setQueryData(f.key, { ...f.original,
        pages: f.original.pages.map((page) => ({ ...page,
          data: page.data.map((entry) => entry.id === current.id ? current : entry) })) })
      old.reject(new ApiClientError('No longer entitled', 'THREAD_NOT_FOUND', 404))
      await pending
      assert.equal(row(f).content, current.content)
    } finally { f.close() }
  })
}

test('an ended stream reader cannot publish a delayed success', async () => {
  const f = seed()
  const delayed = deferred()
  let active = true
  try {
    const pending = refreshThreadMessage(f.client, api(() => delayed.promise), threadId, f.target.id, () => active)
    await tick()
    active = false
    delayed.resolve({ message: { ...f.target, content: 'Retired stream edit' } })
    await pending
    assert.equal(row(f).content, f.target.content)
  } finally { f.close() }
})

test('a retry queued before retirement cannot suppress the new generation retry', async () => {
  const f = seed()
  try {
    reconcileThreadMessages(f.client, threadId)
    retireTeamContent()
    activateTeamContent(identity)
    f.client.setQueryData(f.key, f.original)
    reconcileThreadMessages(f.client, threadId)
    await settled()
    assert.equal(f.client.getQueryState(f.key)!.isInvalidated, true)
  } finally { f.close() }
})
