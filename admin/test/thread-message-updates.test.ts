import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryObserver } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { refreshThreadMessage, hasCachedThreadMessage } from '../src/facades/threads/message-updates'
import { replaceThreadMessageInPages, type ThreadMessagePages } from '../src/facades/threads/queries'
import { threadKeys } from '../src/facades/threads/keys'
import { projectCachedRead } from '../src/providers/read-cache-policy'
import { api, fixture, message, pages, settled, threadId, uid } from './thread-message-update-fixture'

for (const count of [1, 5, 20]) test(`an older edit with ${count} loaded pages reads one row and preserves every cursor`, async () => {
  const f = fixture()
  const key = threadKeys.messages(threadId)
  const original = pages(count)
  const oldest = original.pages.at(-1)!
  oldest.data[0] = { ...oldest.data[0]!, replyCount: 9, unreadReplyCount: 7 }
  const target = original.pages.at(-1)!.data[0]!
  const updated = { ...target, content: 'An exactly edited old message', editedAt: '2026-10-16T12:00:00.000Z' }
  f.client.setQueryData(key, original)
  f.client.setQueryData(threadKeys.message(threadId, target.id), { message: target, viewerFollowing: true })
  let histories = 0
  const observer = new QueryObserver(f.client, { queryKey: key, queryFn: async () => {
    histories += 1; return original
  } })
  const unsubscribe = observer.subscribe(() => {})
  const reads: string[] = []
  try {
    await refreshThreadMessage(f.client, api(async (path) => {
      reads.push(path); return { message: updated }
    }), threadId, target.id)
    const current = f.client.getQueryData<ThreadMessagePages>(key)!
    assert.deepEqual(reads, [`/api/threads/${threadId}/messages/${target.id}`])
    assert.equal(histories, 0)
    assert.deepEqual(current.pageParams, original.pageParams)
    assert.deepEqual(current.pages.map((page) => page.meta), original.pages.map((page) => page.meta))
    assert.deepEqual(current.pages.flatMap((page) => page.data.map((row) => row.id)),
      original.pages.flatMap((page) => page.data.map((row) => row.id)))
    assert.equal(current.pages.at(-1)!.data[0]!.content, updated.content)
    assert.equal(current.pages.at(-1)!.data[0]!.unreadReplyCount, 7, 'A plain body edit preserves the root read marker')
    if (count > 1) assert.equal(current.pages[0], original.pages[0])
    const detail = f.client.getQueryData<{ message: typeof target }>(threadKeys.message(threadId, target.id))!
    assert.equal(detail.message.content, updated.content)
    assert.equal(detail.message.unreadReplyCount, 7)
    assert.equal(projectCachedRead(key, current), undefined, 'history bodies remain memory-only')
    assert.equal(projectCachedRead(threadKeys.message(threadId, target.id), { message: updated }), undefined)
  } finally { unsubscribe(); f.close() }
})

test('patching unknown ids creates nothing; removing an old row keeps an empty page and its boundary', () => {
  const original = pages(5)
  const target = original.pages[4]!.data[0]!
  assert.equal(replaceThreadMessageInPages(undefined, target.id, target), undefined)
  assert.equal(replaceThreadMessageInPages(original, uid(999), target), original)
  const removed = replaceThreadMessageInPages(original, target.id, null)!
  assert.deepEqual(removed.pages[4]!.data, [])
  assert.equal(removed.pages[4]!.meta, original.pages[4]!.meta)
  assert.equal(removed.pageParams, original.pageParams)
  assert.equal(removed.pages[0], original.pages[0])
})

test('reply edits update their loaded page and the entitled root counter without history refresh', async () => {
  const f = fixture()
  const root = message(60, { replyCount: 20, unreadReplyCount: 2 })
  const replies = pages(20, root.id)
  const reply = replies.pages.at(-1)!.data[0]!
  f.client.setQueryData(threadKeys.messages(threadId), { pages: [{ data: [root] }], pageParams: [undefined] })
  f.client.setQueryData(threadKeys.repliesOf(threadId, root.id), replies)
  f.client.setQueryData(threadKeys.message(threadId, root.id), { message: root })
  const reads: string[] = []
  try {
    await refreshThreadMessage(f.client, api(async (path) => {
      reads.push(path)
      return { message: path.endsWith(root.id) ? { ...root, unreadReplyCount: 1 }
        : { ...reply, content: '', deletedAt: '2026-10-16T12:00:00.000Z' } }
    }), threadId, reply.id)
    assert.equal(reads.length, 2, 'one changed reply and one root, independent of history depth')
    const current = f.client.getQueryData<ThreadMessagePages>(threadKeys.repliesOf(threadId, root.id))!
    assert.equal(current.pages.at(-1)!.data[0]!.content, '')
    assert.deepEqual(current.pageParams, replies.pageParams)
    const detail = f.client.getQueryData<{ message: typeof root }>(threadKeys.message(threadId, root.id))!
    const main = f.client.getQueryData<ThreadMessagePages>(threadKeys.messages(threadId))!
    assert.equal(detail.message.unreadReplyCount, 1)
    assert.equal(main.pages[0]!.data[0]!.unreadReplyCount, 1)
  } finally { f.close() }
})

test('an older server omitting the root read projection cannot erase its cached unread marker', () => {
  const root = message(1, { unreadReplyCount: 7 })
  const original: ThreadMessagePages = { pages: [{ data: [root] }], pageParams: [undefined] }
  const { unreadReplyCount: _count, ...olderServer } = root
  assert.equal(_count, 7)
  const current = replaceThreadMessageInPages(original, root.id, { ...olderServer, content: 'Edited' })!
  assert.equal(current.pages[0]!.data[0]!.unreadReplyCount, 7)
})

test('a canonical restricted edit removes the old body and social metadata from every loaded copy', async () => {
  const f = fixture()
  const target = message(1, { content: 'Private old body', metadata: { privateCanary: 'old derived card' },
    reactions: [{ id: uid(800), messageId: uid(101), userId: uid(3), emoji: '👀',
      createdAt: '2026-10-16T09:00:00.000Z' }] })
  const key = threadKeys.messages(threadId)
  f.client.setQueryData(key, { pages: [{ data: [target] }], pageParams: [undefined] })
  f.client.setQueryData(threadKeys.message(threadId, target.id), { message: target })
  const restricted = message(1, { content: '', restricted: true, reactions: [], replyParticipantIds: [] })
  try {
    await refreshThreadMessage(f.client, api(async () => ({ message: restricted })), threadId, target.id)
    for (const data of [f.client.getQueryData(key), f.client.getQueryData(threadKeys.message(threadId, target.id))]) {
      assert.equal(JSON.stringify(data).includes('Private old body'), false)
      assert.equal(JSON.stringify(data).includes('old derived card'), false)
      assert.equal(JSON.stringify(data).includes('👀'), false)
    }
    assert.equal(f.client.getQueryData<ThreadMessagePages>(key)!.pages[0]!.data[0]!.restricted, true)
  } finally { f.close() }
})

for (const status of [403, 404]) test(`permanent ${status} clears old row/detail/preview bodies without affecting another thread`, async () => {
  const f = fixture()
  const original = pages(5)
  const target = original.pages.at(-1)!.data[0]!
  const other = message(90, { threadId: uid(91), content: 'Independent thread body' })
  f.client.setQueryData(threadKeys.messages(threadId), original)
  f.client.setQueryData(threadKeys.message(threadId, target.id), { message: target })
  f.client.setQueryData(threadKeys.messages(other.threadId), { pages: [{ data: [other] }], pageParams: [undefined] })
  const previewKey = threadKeys.activity(false)
  f.client.setQueryData(previewKey, { pages: [{ items: [{ rootMessageId: target.id, threadId, threadTitle: null,
    threadAgentId: null, channelId: uid(92), channelLabel: 'Room', root: target, recentReplies: [],
    latestReply: { id: uid(93), content: 'Preview', createdAt: target.createdAt }, replyCount: 1, unread: true }],
  unreadTotal: 1, hasMore: false }], pageParams: [undefined] })
  try {
    await refreshThreadMessage(f.client, api(async () => { throw new ApiClientError('Refused', status === 404
      ? 'MESSAGE_NOT_FOUND' : 'FORBIDDEN', status) }), threadId, target.id)
    assert.ok(!JSON.stringify(f.client.getQueryData(threadKeys.messages(threadId)) ?? null).includes(target.content))
    assert.equal(f.client.getQueryData(threadKeys.message(threadId, target.id)), undefined)
    assert.equal(f.client.getQueryData(previewKey), undefined)
    assert.ok(hasCachedThreadMessage(f.client, other.threadId, other.id))
    if (status === 404) {
      const current = f.client.getQueryData<ThreadMessagePages>(threadKeys.messages(threadId))!
      assert.deepEqual(current.pageParams, original.pageParams)
      assert.equal(current.pages.length, original.pages.length)
    }
  } finally { f.close() }
})

test('a transient read error retains content and uses the existing scoped retry; unknown coverage does too', async () => {
  const f = fixture()
  const key = threadKeys.messages(threadId)
  const original = pages(5)
  const target = original.pages.at(-1)!.data[0]!
  f.client.setQueryData(key, original)
  try {
    await refreshThreadMessage(f.client, api(async () => { throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503) }),
      threadId, target.id)
    assert.equal(f.client.getQueryData(key), original)
    await settled()
    assert.equal(f.client.getQueryState(key)!.isInvalidated, true)
    let reads = 0
    await refreshThreadMessage(f.client, api(async () => {
      reads += 1; return { message: target }
    }), threadId, uid(999))
    await settled()
    assert.equal(reads, 0, 'an unknown row never becomes a fabricated cache record')
  } finally { f.close() }
})
