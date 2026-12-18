import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import type { ThreadMessageRecord } from '../src/lib/api-client'
import { cacheSentThreadMessage } from '../src/facades/messages/sent-message-cache'
import { threadKeys } from '../src/facades/threads/keys'
import { flattenThreadMessagePages, type ThreadMessagePages } from '../src/facades/threads/queries'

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
