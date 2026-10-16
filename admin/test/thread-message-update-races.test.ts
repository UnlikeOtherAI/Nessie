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

for (const newerRestricted of [true, false]) for (const detail of ['existing', 'new']) {
  test(`a held ${newerRestricted ? 'readable' : 'restricted'} response cannot replace a newer ${detail} detail`, async () => {
    const f = seed()
    const old = deferred()
    const fresh = deferred()
    const detailKey = threadKeys.message(threadId, f.target.id)
    if (detail === 'existing') f.client.setQueryData(detailKey, { message: f.target })
    const newer = message(1, newerRestricted ? { content: '', restricted: true, reactions: [] }
      : { content: 'Newer entitled detail B' })
    const older = message(1, newerRestricted ? { content: 'Old entitled body A' }
      : { content: '', restricted: true, reactions: [] })
    let reads = 0
    try {
      const pending = refreshThreadMessage(f.client, api(() => ++reads === 1 ? old.promise : fresh.promise),
        threadId, f.target.id)
      await tick()
      await f.client.fetchQuery({ queryKey: detailKey, staleTime: 0, queryFn: async () => ({ message: newer }) })
      assert.equal(row(f), f.target, 'history still carries A when the independent detail read accepts B')
      old.resolve({ message: older })
      await tick()
      assert.equal(reads, 2, 'the conflicting response requires one fresh entitled read')
      assert.equal(f.client.getQueryData<{ message: ThreadMessageRecord }>(detailKey)!.message.content, newer.content)
      assert.equal(row(f), f.target, 'no surface is patched before the entire receipt set is accepted')
      fresh.resolve({ message: newer })
      await pending
      assert.equal(row(f).content, newer.content)
      assert.equal(row(f).restricted, newer.restricted)
      assert.deepEqual(f.client.getQueryData<ThreadMessagePages>(f.key)!.pageParams, f.original.pageParams)
    } finally { f.close() }
  })
}

test('a deeply equal newer successful detail read still supersedes the older incremental receipt', async () => {
  const f = seed()
  const old = deferred()
  const fresh = deferred()
  const detailKey = threadKeys.message(threadId, f.target.id)
  f.client.setQueryData(detailKey, { message: f.target })
  const before = f.client.getQueryData(detailKey)
  const count = f.client.getQueryState(detailKey)!.dataUpdateCount
  let reads = 0
  try {
    const pending = refreshThreadMessage(f.client, api(() => ++reads === 1 ? old.promise : fresh.promise),
      threadId, f.target.id)
    await tick()
    await f.client.fetchQuery({ queryKey: detailKey, staleTime: 0,
      queryFn: async () => ({ message: { ...f.target } }) })
    assert.equal(f.client.getQueryData(detailKey), before, 'TanStack structural sharing reuses the same data')
    assert.equal(f.client.getQueryState(detailKey)!.dataUpdateCount, count + 1)
    old.resolve({ message: { ...f.target, content: 'Superseded older body' } })
    await tick()
    assert.equal(reads, 2)
    assert.equal(f.client.getQueryData(detailKey), before)
    assert.equal(row(f).content, f.target.content)
    fresh.resolve({ message: f.target })
    await pending
    assert.equal(row(f).content, f.target.content)
  } finally { f.close() }
})

for (const status of [403, 404]) {
  test(`a late ${status} cannot retire a newer successful detail read on the same Query`, async () => {
    const f = seed()
    const old = deferred()
    const fresh = deferred()
    const detailKey = threadKeys.message(threadId, f.target.id)
    f.client.setQueryData(detailKey, { message: f.target })
    const newer = { ...f.target, content: 'Newly accepted canonical detail' }
    let reads = 0
    try {
      const pending = refreshThreadMessage(f.client, api(() => ++reads === 1 ? old.promise : fresh.promise),
        threadId, f.target.id)
      await tick()
      await f.client.fetchQuery({ queryKey: detailKey, staleTime: 0, queryFn: async () => ({ message: newer }) })
      old.reject(new ApiClientError('Old refusal', status === 403 ? 'FORBIDDEN' : 'MESSAGE_NOT_FOUND', status))
      await tick()
      assert.equal(reads, 2)
      assert.equal(f.client.getQueryData<{ message: ThreadMessageRecord }>(detailKey)!.message.content, newer.content)
      assert.equal(row(f), f.target, 'an old thread refusal cannot clear still-current history')
      fresh.resolve({ message: newer })
      await pending
      assert.equal(row(f).content, newer.content)
    } finally { f.close() }
  })
}

for (const surface of ['history', 'detail'] as const) for (const outcome of [200, 403, 404]) {
  test(`a late ${outcome} cannot write into a same-generation replacement ${surface} Query`, async () => {
    const f = seed()
    const old = deferred()
    const fresh = deferred()
    const detailKey = threadKeys.message(threadId, f.target.id)
    f.client.setQueryData(detailKey, { message: f.target })
    const key = surface === 'history' ? f.key : detailKey
    const replaced = f.client.getQueryCache().find({ queryKey: key, exact: true })!
    const replacementData = f.client.getQueryData(key)
    let reads = 0
    try {
      const pending = refreshThreadMessage(f.client, api(() => ++reads === 1 ? old.promise : fresh.promise),
        threadId, f.target.id)
      await tick()
      f.client.removeQueries({ queryKey: key, exact: true })
      f.client.setQueryData(key, replacementData)
      const replacement = f.client.getQueryCache().find({ queryKey: key, exact: true })!
      assert.notEqual(replacement, replaced)
      assert.equal(replacement.state.data, replaced.state.data, 'the data reference itself can be identical')
      if (outcome === 200) old.resolve({ message: { ...f.target, content: 'Superseded old response' } })
      else old.reject(new ApiClientError('Old refusal', outcome === 403 ? 'FORBIDDEN' : 'MESSAGE_NOT_FOUND', outcome))
      await tick()
      assert.equal(reads, 2)
      assert.equal(replacement.state.data, replacementData)
      assert.equal(replacement.state.status, 'success', 'an old refusal cannot retire a replacement')
      assert.equal(row(f).content, f.target.content)
      fresh.resolve({ message: { ...f.target, content: 'Current canonical body' } })
      await pending
      assert.equal(row(f).content, 'Current canonical body')
      assert.equal(f.client.getQueryData<{ message: ThreadMessageRecord }>(detailKey)!.message.content,
        'Current canonical body')
    } finally { f.close() }
  })
}

for (const change of ['event', 'mutation'] as const) {
  test(`a reply ${change} arriving during its root read gets a bounded follow-up`, async () => {
    const f = fixture()
    const root = message(60, { replyCount: 20, unreadReplyCount: 5 })
    const replies = pages(20, root.id)
    const reply = replies.pages.at(-1)!.data[0]!
    const replyKey = threadKeys.repliesOf(threadId, root.id)
    f.client.setQueryData(threadKeys.messages(threadId), { pages: [{ data: [root] }], pageParams: [undefined] })
    f.client.setQueryData(replyKey, replies)
    f.client.setQueryData(threadKeys.message(threadId, root.id), { message: root })
    const heldRoot = deferred()
    const write = Promise.withResolvers<void>()
    let replyReads = 0
    let rootReads = 0
    const transport = api(async (path) => path.endsWith(root.id)
      ? ++rootReads === 1 ? heldRoot.promise : { message: { ...root, unreadReplyCount: 3 } }
      : { message: { ...reply, content: `Reply version ${++replyReads}` } })
    try {
      const first = refreshThreadMessage(f.client, transport, threadId, reply.id)
      await tick()
      assert.equal(rootReads, 1)
      assert.equal(replyReads, 1)
      const mutation = change === 'mutation'
        ? runThreadMessageMutation(f.client, threadId, reply.id, () => write.promise) : Promise.resolve()
      const second = refreshThreadMessage(f.client, transport, threadId, reply.id)
      assert.equal(first, second, 'the changed reply joins the pending owner while the root is held')
      heldRoot.resolve({ message: { ...root, unreadReplyCount: 4 } })
      if (change === 'mutation') {
        await tick()
        assert.equal(replyReads, 1, 'the follow-up must wait for the newer write')
        write.resolve()
      }
      await mutation
      await Promise.all([first, second])
      assert.equal(replyReads, 2)
      assert.equal(rootReads, 2)
      const current = f.client.getQueryData<ThreadMessagePages>(replyKey)!
      assert.equal(current.pages.at(-1)!.data[0]!.content, 'Reply version 2')
      assert.deepEqual(current.pageParams, replies.pageParams)
      assert.equal(f.client.getQueryState(replyKey)!.isInvalidated, false, 'no full reply-history reconciliation')
    } finally { f.close() }
  })
}

test('continuous competing successful reads bound targeted retries and retain scoped recovery', async () => {
  const f = seed()
  const detailKey = threadKeys.message(threadId, f.target.id)
  f.client.setQueryData(detailKey, { message: f.target })
  let reads = 0
  try {
    await refreshThreadMessage(f.client, api(async () => {
      reads += 1
      f.client.setQueryData(detailKey, { message: f.target })
      return { message: { ...f.target, content: 'A continuously superseded body' } }
    }), threadId, f.target.id)
    assert.ok(reads > 1 && reads <= 3, 'churn cannot keep issuing one-message reads indefinitely')
    assert.equal(row(f).content, f.target.content)
    await settled()
    assert.equal(f.client.getQueryState(f.key)!.isInvalidated, true)
  } finally { f.close() }
})

test('a deferred reconciliation cannot invalidate a replacement Query with the same key', async () => {
  const f = seed()
  try {
    reconcileThreadMessages(f.client, threadId)
    f.client.removeQueries({ queryKey: f.key, exact: true })
    f.client.setQueryData(f.key, f.original)
    await settled()
    assert.equal(f.client.getQueryState(f.key)!.isInvalidated, false)
  } finally { f.close() }
})
