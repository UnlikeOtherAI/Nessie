// What the client does with a truncated replay (horizontal-scaling audit 2.9).
//
// The server caps how many events one replay may carry and now says so, with a
// `realtime.gap` frame after truncated or unclassified legacy replay. This
// pins the canonical wire name/reasons and the actual SSE-reader-to-REST-cache
// behavior. API formatter tests pin the producing side independently, without
// coupling this client test to the location or syntax of the server function.

import assert from 'node:assert/strict'
import test from 'node:test'

import { QueryClient, QueryObserver } from '@tanstack/react-query'

import { readSseStream, type SseFrame } from '../src/lib/sse.js'
import { threadKeys } from '../src/facades/threads/keys.js'
import { paginationKeys } from '../src/lib/query-keys.js'
import { isThreadReadPresentationWithheld } from '../src/facades/threads/message-read-reconciliation.js'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'
import {
  createRealtimeGapBootstrap,
  handleRealtimeGapFrame,
  isRealtimeGapFrame,
  REALTIME_GAP_EVENT,
} from '../src/facades/realtime/realtime-gap.js'

const frame = (event: string): SseFrame => ({ data: '{}', event, id: '' })

test('the canonical SSE gap contract preserves its reason without advancing the replay watermark', async () => {
  for (const reason of ['replay_truncated', 'replay_scope_missing', 'replay_unavailable',
    'replay_cursor_unavailable', 'replay_cursor_invalid']) {
    const wire = 'id: 41\nevent: alert.created\ndata: {}\n\n'
      + 'event: realtime.gap\ndata: ' + JSON.stringify({ reason }) + '\n\n'
    const bytes = new TextEncoder().encode(wire)
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7))
      controller.close()
    } })
    let watermark = ''
    let bootstraps = 0
    await readSseStream(body, (parsed) => {
      if (parsed.id !== undefined) watermark = parsed.id
      if (handleRealtimeGapFrame(parsed, () => { bootstraps += 1 })) {
        assert.equal(parsed.id, undefined)
        assert.deepEqual(JSON.parse(parsed.data ?? '{}'), { reason })
        assert.equal(watermark, '41', 'a generic gap is not a replayable event')
      }
    })
    assert.equal(bootstraps, 1)
  }
})

test('a gap frame triggers the bootstrap and nothing else does', () => {
  const bootstraps: number[] = []
  const bootstrap = () => bootstraps.push(1)

  assert.equal(handleRealtimeGapFrame(frame(REALTIME_GAP_EVENT), bootstrap), true)
  assert.equal(bootstraps.length, 1, 'a gap frame must be acted on')

  for (const other of ['alert.created', 'message.new', 'thread.read', '']) {
    assert.equal(handleRealtimeGapFrame(frame(other), bootstrap), false)
  }
  assert.equal(bootstraps.length, 1, 'an ordinary event must not bootstrap anything')
  assert.equal(isRealtimeGapFrame(frame('alert.created')), false)
})

test('the bootstrap really invalidates the cached REST reads, not a filtered slice', async () => {
  // A real QueryClient: the assertion is what React Query ends up believing
  // about the cache, not that some method was called.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
  })
  const keys = [['alerts', 'summary'], ['threads', 'activity'], ['channels', 'list']]
  for (const key of keys) {
    queryClient.setQueryData(key, { seeded: true })
  }
  for (const key of keys) {
    assert.equal(
      queryClient.getQueryState(key)?.isInvalidated,
      false,
      'a freshly seeded query starts valid, or this test proves nothing',
    )
  }

  handleRealtimeGapFrame(frame(REALTIME_GAP_EVENT), createRealtimeGapBootstrap(queryClient))
  // `invalidateQueries` marks synchronously and refetches active queries after;
  // none of these are mounted, so the mark is the whole observable effect.
  await Promise.resolve()

  for (const key of keys) {
    assert.equal(
      queryClient.getQueryState(key)?.isInvalidated,
      true,
      `${JSON.stringify(key)} must be re-read: a truncated replay says nothing about which surface the withheld events touched`,
    )
  }
})

test('a legacy replay scope gap refreshes active REST reads and marks dormant reads stale', async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: {
    retry: false, gcTime: Infinity, staleTime: Infinity,
  } } })
  const activeKey = ['channels', 'selected-team']
  const dormantKey = ['threads', 'activity']
  queryClient.setQueryData(activeKey, ['Previously authorized view'])
  queryClient.setQueryData(dormantKey, { seeded: true })
  let reads = 0
  const observer = new QueryObserver(queryClient, { queryKey: activeKey, staleTime: Infinity,
    queryFn: async () => { reads += 1; return ['Canonical currently authorized view'] },
  })
  const unsubscribe = observer.subscribe(() => undefined)
  try {
    assert.equal(reads, 0, 'the starting cache is fresh')
    const wire = 'event: realtime.gap\ndata: {"reason":"replay_scope_missing"}\n\n'
    await readSseStream(new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new TextEncoder().encode(wire)); controller.close()
    } }), (parsed) => { handleRealtimeGapFrame(parsed, createRealtimeGapBootstrap(queryClient)) })
    await new Promise((done) => setTimeout(done, 0))
    assert.equal(reads, 1)
    assert.deepEqual(queryClient.getQueryData(activeKey), ['Canonical currently authorized view'])
    assert.equal(queryClient.getQueryState(dormantKey)?.isInvalidated, true)
  } finally { unsubscribe(); queryClient.clear() }
})

test('a global gap marks concrete thread bodies without inventing receipts for summaries or placeholders', () => {
  activateTeamContent({ apiOrigin: 'https://app.example', userId: 'reader', organizationId: 'org', teamId: 'team' })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const bodyKeys = [threadKeys.messages('one'), threadKeys.repliesOf('one', 'root'), threadKeys.message('one', 'root'),
    threadKeys.messages('sibling'),
    paginationKeys.page(threadKeys.activity(false), '{}', undefined, 'forward', 25),
    paginationKeys.page(threadKeys.activity(false), '{}', 'dormant-page', 'forward', 25),
    paginationKeys.page(threadKeys.activity(true), '{"unread":"true"}', undefined, 'forward', 25)]
  const otherKeys = [threadKeys.messages(), threadKeys.repliesOf('one'), threadKeys.message('one'),
    threadKeys.activitySummary, threadKeys.unreadDirectMessageSummary, ['channels', 'one', 'messages']]
  try {
    for (const key of [...bodyKeys, ...otherKeys]) client.setQueryData(key, { body: 'Retained cached result' })
    createRealtimeGapBootstrap(client)()
    for (const key of bodyKeys) assert.equal(isThreadReadPresentationWithheld(client, key), true)
    for (const key of otherKeys) assert.equal(isThreadReadPresentationWithheld(client, key), false)
    for (const key of [...bodyKeys, ...otherKeys]) {
      assert.deepEqual(client.getQueryData(key), { body: 'Retained cached result' }, 'no body is copied or erased')
      assert.equal(client.getQueryState(key)?.isInvalidated, true, 'all existing reads retain ordinary stale behavior')
    }
    retireTeamContent()
    for (const key of bodyKeys) assert.equal(isThreadReadPresentationWithheld(client, key), false)
  } finally { client.clear(); retireTeamContent() }
})
