import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import type { ThreadMessageRecord } from '../src/lib/api-client'
import { cacheSentThreadMessage } from '../src/facades/messages/sent-message-cache'
import { threadKeys } from '../src/facades/threads/keys'
import {
  flattenThreadMessagePages,
  patchThreadMessageReplyMeta,
  type ThreadMessagePages,
} from '../src/facades/threads/queries'

/** A sent message is kept with the screen it was written on (`sent-from-window.ts`). */
const onScreen = (run: () => void | Promise<void>) => async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { location: { pathname: '/channels/thread' } },
  })
  try { await run() } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

const message = (id: string, rootMessageId: string | null = null): ThreadMessageRecord => ({
  id, rootMessageId, threadId: 'thread', role: 'user', userId: 'viewer',
  content: 'The same text', createdAt: '2026-10-11T22:38:00.000Z',
})
const client = () => new QueryClient({ defaultOptions: {
  queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity },
} })

test('accepted sends preserve older pages and identical text remains separate by message id', onScreen(() => {
  const queries = client()
  const key = threadKeys.messages('thread')
  const older = { data: [message('old')], meta: { hasMore: false, nextCursor: null } }
  queries.setQueryData<ThreadMessagePages>(key, {
    pageParams: [undefined, 'older'],
    pages: [{ data: [message('first')], meta: { hasMore: true, nextCursor: 'older' } }, older],
  })
  try {
    cacheSentThreadMessage(queries, message('second'))
    cacheSentThreadMessage(queries, message('second'))
    const pages = queries.getQueryData<ThreadMessagePages>(key)!
    assert.deepEqual(flattenThreadMessagePages(pages).map((row) => row.id), ['first', 'old', 'second'])
    assert.deepEqual(pages.pageParams, [undefined, 'older'])
    assert.deepEqual(pages.pages[1], older)
    assert.equal(pages.pages[0]?.meta?.nextCursor, 'older')
    assert.equal(queries.getQueryState(key)?.isInvalidated, true, 'mount still reads complete history')
  } finally { queries.clear() }
}))

test('a reply acknowledgement enters only its own reply feed', onScreen(() => {
  const queries = client()
  try {
    cacheSentThreadMessage(queries, message('reply', 'root'))
    assert.equal(queries.getQueryData(threadKeys.messages('thread')), undefined)
    assert.equal(queries.getQueryData(threadKeys.repliesOf('thread', 'another-root')), undefined)
    assert.equal(queries.getQueryData(threadKeys.messages('another-thread')), undefined)
    const pages = queries.getQueryData<ThreadMessagePages>(threadKeys.repliesOf('thread', 'root'))
    assert.deepEqual(flattenThreadMessagePages(pages).map((row) => row.id), ['reply'])
  } finally { queries.clear() }
}))

test('a history snapshot started before acceptance cannot erase the acknowledged message', onScreen(async () => {
  const queries = client()
  const key = threadKeys.messages('thread')
  let release!: (value: { data: ThreadMessageRecord[] }) => void
  let started!: () => void
  const requested = new Promise<void>((resolve) => { started = resolve })
  const history = queries.fetchInfiniteQuery({
    queryKey: key, initialPageParam: undefined, getNextPageParam: () => undefined,
    queryFn: () => {
      started()
      // This transport ignores cancellation; its eventual response must still
      // be retired by the query cache rather than applied over the send.
      return new Promise<{ data: ThreadMessageRecord[] }>((resolve) => { release = resolve })
    },
  })
  try {
    await requested
    cacheSentThreadMessage(queries, message('accepted'))
    release({ data: [] })
    assert.deepEqual(flattenThreadMessagePages(await history).map((row) => row.id), ['accepted'])
    await Promise.resolve()
    assert.deepEqual(flattenThreadMessagePages(queries.getQueryData<ThreadMessagePages>(key))
      .map((row) => row.id), ['accepted'])
  } finally { queries.clear() }
}))

test('posting reply #2 immediately increments the cached parent message replyCount without reload', onScreen(() => {
  const queries = client()
  const messagesKey = threadKeys.messages('thread')
  const rootKey = threadKeys.message('thread', 'root')
  const rootMessage: ThreadMessageRecord = {
    ...message('root'),
    replyCount: 1,
    lastReplyAt: '2026-10-11T22:39:00.000Z',
    replyParticipantIds: ['user-a'],
  }
  const reply2: ThreadMessageRecord = {
    ...message('reply-2', 'root'),
    userId: 'user-b',
    createdAt: '2026-10-11T22:40:00.000Z',
  }
  queries.setQueryData<ThreadMessagePages>(messagesKey, {
    pageParams: [undefined, 'older'],
    pages: [
      { data: [message('newest')], meta: { hasMore: true, nextCursor: 'older' } },
      { data: [rootMessage], meta: { hasMore: false, nextCursor: null } },
    ],
  })
  queries.setQueryData<{ message: ThreadMessageRecord }>(rootKey, { message: rootMessage })
  try {
    cacheSentThreadMessage(queries, reply2)
    // Repeated acknowledgement of the same reply id must remain idempotent.
    cacheSentThreadMessage(queries, reply2)

    const parent = flattenThreadMessagePages(queries.getQueryData<ThreadMessagePages>(messagesKey))
      .find((entry) => entry.id === 'root')
    assert.equal(parent?.replyCount, 2)
    assert.equal(parent?.lastReplyAt, '2026-10-11T22:40:00.000Z')
    assert.deepEqual(parent?.replyParticipantIds, ['user-a', 'user-b'])

    const rootDetail = queries.getQueryData<{ message: ThreadMessageRecord }>(rootKey)
    assert.equal(rootDetail?.message.replyCount, 2)
    assert.equal(rootDetail?.message.lastReplyAt, '2026-10-11T22:40:00.000Z')
    assert.deepEqual(rootDetail?.message.replyParticipantIds, ['user-a', 'user-b'])
    assert.equal(queries.getQueryState(messagesKey)?.isInvalidated, true)
  } finally { queries.clear() }
}))

test('reply acknowledgement does not double-increment if message.reply.meta already landed', onScreen(() => {
  const queries = client()
  const messagesKey = threadKeys.messages('thread')
  const rootMessage: ThreadMessageRecord = {
    ...message('root'),
    replyCount: 1,
    lastReplyAt: '2026-10-11T22:39:00.000Z',
    replyParticipantIds: ['user-a'],
  }
  const reply2: ThreadMessageRecord = {
    ...message('reply-2', 'root'),
    userId: 'user-b',
    createdAt: '2026-10-11T22:40:00.000Z',
  }
  queries.setQueryData<ThreadMessagePages>(messagesKey, {
    pageParams: [undefined],
    pages: [{ data: [rootMessage], meta: { hasMore: false, nextCursor: null } }],
  })
  try {
    queries.setQueryData<ThreadMessagePages>(messagesKey, (pages) => patchThreadMessageReplyMeta(pages, {
      rootMessageId: 'root',
      replyCount: 2,
      lastReplyAt: '2026-10-11T22:40:00.000Z',
      replyParticipantIds: ['user-a', 'user-b'],
    }))
    cacheSentThreadMessage(queries, reply2)
    const parent = flattenThreadMessagePages(queries.getQueryData<ThreadMessagePages>(messagesKey))
      .find((entry) => entry.id === 'root')
    assert.equal(parent?.replyCount, 2)
    assert.deepEqual(parent?.replyParticipantIds, ['user-a', 'user-b'])
  } finally { queries.clear() }
}))

test('a stale pre-send channel messages fetch cannot overwrite the incremented replyCount', onScreen(async () => {
  const queries = client()
  const messagesKey = threadKeys.messages('thread')
  const rootWithOneReply: ThreadMessageRecord = {
    ...message('root'),
    replyCount: 1,
    lastReplyAt: '2026-10-11T22:39:00.000Z',
    replyParticipantIds: ['user-a'],
  }
  queries.setQueryData<ThreadMessagePages>(messagesKey, {
    pageParams: [undefined],
    pages: [{ data: [rootWithOneReply], meta: { hasMore: false, nextCursor: null } }],
  })
  let release!: (value: { data: ThreadMessageRecord[] }) => void
  let started!: () => void
  const requested = new Promise<void>((resolve) => { started = resolve })
  const staleFetch = queries.fetchInfiniteQuery({
    queryKey: messagesKey, initialPageParam: undefined, getNextPageParam: () => undefined, staleTime: 0,
    queryFn: () => {
      started()
      return new Promise<{ data: ThreadMessageRecord[] }>((resolve) => { release = resolve })
    },
  })
  try {
    await requested
    cacheSentThreadMessage(queries, {
      ...message('reply-2', 'root'),
      createdAt: '2026-10-11T22:40:00.000Z',
    })
    release({ data: [rootWithOneReply] })
    await staleFetch.catch(() => undefined)
    await Promise.resolve()
    const parent = flattenThreadMessagePages(queries.getQueryData<ThreadMessagePages>(messagesKey))
      .find((entry) => entry.id === 'root')
    assert.equal(parent?.replyCount, 2)
  } finally { queries.clear() }
}))
