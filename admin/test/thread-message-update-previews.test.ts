import assert from 'node:assert/strict'
import test from 'node:test'
import { isCancelledError, onlineManager, QueryObserver } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { ThreadActivityResponseSchema } from '@nessie/schemas'
import { refreshThreadMessage } from '../src/facades/threads/message-updates'
import { threadKeys } from '../src/facades/threads/keys'
import { paginationKeys } from '../src/lib/query-keys'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import type { ThreadMessagePages } from '../src/facades/threads/queries'
import type { ThreadMessageRecord } from '../src/lib/api-client'
import { api, fixture, identity, message, pages, settled, threadId, tick, uid } from './thread-message-update-fixture'

const canary = 'Earlier readable inbox body must not return'
const target = message(1, { content: canary })
const restricted = message(1, { content: '', restricted: true, reactions: [] })
const deleted = message(1, { content: '', deletedAt: '2026-10-16T12:00:00.000Z', reactions: [] })
const unrelated = message(2, { threadId: uid(501), content: 'Still entitled independent conversation' })
const projection = (withTarget: boolean) => ThreadActivityResponseSchema.parse({
  items: [...(withTarget ? [{ rootMessageId: target.id, threadId, threadTitle: null, threadAgentId: null,
    channelId: uid(90), channelLabel: 'Entitled room', root: target, recentReplies: [],
    latestReply: { id: uid(91), content: canary, createdAt: target.createdAt }, replyCount: 1, unread: true }] : []),
  { rootMessageId: unrelated.id, threadId: unrelated.threadId, threadTitle: null, threadAgentId: null,
    channelId: uid(502), channelLabel: 'Independent room', root: unrelated, recentReplies: [],
    latestReply: { id: uid(503), content: unrelated.content, createdAt: unrelated.createdAt },
    replyCount: 1, unread: true }],
  unreadTotal: withTarget ? 2 : 1, hasMore: false,
})
const envelope = (shape: 'paged' | 'infinite', withTarget: boolean) => shape === 'paged'
  ? { data: projection(withTarget), meta: { hasMore: false, nextCursor: null, prevCursor: null } }
  : { pages: [projection(withTarget)], pageParams: [undefined] }
const previewKey = (shape: 'paged' | 'infinite') => shape === 'paged'
  ? paginationKeys.page(threadKeys.activity(false), '', undefined, 'forward', 25) : threadKeys.activity(false)
const result = (status: number, tombstone = false): Promise<{ message: ThreadMessageRecord }> => status === 200
  ? Promise.resolve({ message: tombstone ? deleted : restricted })
  : Promise.reject(new ApiClientError('Canonical refusal', status === 403 ? 'FORBIDDEN' : 'MESSAGE_NOT_FOUND', status))
const seed = () => {
  const f = fixture()
  const history = pages(5)
  history.pages.at(-1)!.data = [target]
  f.client.setQueryData(threadKeys.messages(threadId), history)
  f.client.setQueryData(threadKeys.message(threadId, target.id), { message: target })
  return f
}
const assertNoBody = (data: unknown) => assert.equal(JSON.stringify(data ?? null).includes(canary), false)
const assertUnrelated = (data: unknown) => assert.equal(JSON.stringify(data ?? null).includes(unrelated.content), true)

for (const shape of ['paged', 'infinite'] as const) for (const initial of [true, false]) {
  for (const status of [200, 403, 404]) for (const tombstone of status === 200 ? [false, true] : [false]) {
    test(`${tombstone ? 'deleted ' : ''}${status} cancels a held ${initial ? 'initial' : 'refetch'} ${shape} body`, async () => {
      const f = seed()
      const key = previewKey(shape)
      const old = Promise.withResolvers<ReturnType<typeof envelope>>()
      const fresh = Promise.withResolvers<ReturnType<typeof envelope>>()
      const safePage = envelope(shape, false)
      if (!initial) f.client.setQueryData(key, safePage)
      let inboxReads = 0
      const observer = new QueryObserver(f.client, { queryKey: key, staleTime: 0, queryFn: () =>
        ++inboxReads === 1 ? old.promise : fresh.promise })
      const unsubscribe = observer.subscribe(() => {})
      const summary = Promise.withResolvers<{ unreadTotal: number }>()
      const summaryObserver = new QueryObserver(f.client, { queryKey: threadKeys.activitySummary,
        queryFn: () => summary.promise })
      const unsubscribeSummary = summaryObserver.subscribe(() => {})
      let targetReads = 0
      try {
        assert.equal(inboxReads, 1)
        assert.equal(f.client.getQueryState(key)!.fetchStatus, 'fetching')
        await refreshThreadMessage(f.client, api(() => {
          targetReads += 1; return result(status, tombstone)
        }), threadId, target.id)
        assertNoBody(f.client.getQueryData(key))
        if (!initial) {
          assert.equal(f.client.getQueryData(key), safePage, 'unaffected cached rows stay visible')
          assertUnrelated(f.client.getQueryData(key))
        }
        old.resolve(envelope(shape, true))
        await tick()
        assertNoBody(f.client.getQueryData(key))
        assert.equal(inboxReads, 2, 'one owning projection replaces the cancelled unknown response')
        assert.equal(targetReads, 1)
        assert.equal(f.client.getQueryState(threadKeys.activitySummary)!.fetchStatus, 'fetching',
          'the compact summary is independent of body-read cancellation')
        assertNoBody(f.client.getQueryData(threadKeys.messages(threadId)))
        assertNoBody(f.client.getQueryData(threadKeys.message(threadId, target.id)))
        fresh.resolve(safePage)
        summary.resolve({ unreadTotal: 7 })
        await settled()
        assert.equal(observer.getCurrentResult().isSuccess, true)
        assertNoBody(observer.getCurrentResult().data)
        assertUnrelated(observer.getCurrentResult().data)
        assert.equal(inboxReads, 2)
        assert.deepEqual(summaryObserver.getCurrentResult().data, { unreadTotal: 7 })
      } finally { unsubscribeSummary(); unsubscribe(); f.close() }
    })
  }
}

for (const initial of [true, false]) for (const status of [200, 403, 404]) {
  test(`${status} cannot cancel a replacement inbox Query until a fresh target proof is accepted`, async () => {
    const f = seed()
    const key = previewKey('paged')
    const old = Promise.withResolvers<ReturnType<typeof envelope>>()
    const replacementRead = Promise.withResolvers<ReturnType<typeof envelope>>()
    const recovered = Promise.withResolvers<ReturnType<typeof envelope>>()
    const targetRead = Promise.withResolvers<{ message: ThreadMessageRecord }>()
    const freshTarget = Promise.withResolvers<{ message: ThreadMessageRecord }>()
    const safePage = envelope('paged', false)
    if (!initial) f.client.setQueryData(key, safePage)
    let inboxReads = 0
    const firstObserver = new QueryObserver(f.client, { queryKey: key, staleTime: 0, queryFn: () => {
      inboxReads += 1; return old.promise
    } })
    const unsubscribeFirst = firstObserver.subscribe(() => {})
    let unsubscribeReplacement = () => {}
    let targetReads = 0
    try {
      const pending = refreshThreadMessage(f.client, api(() =>
        ++targetReads === 1 ? targetRead.promise : freshTarget.promise), threadId, target.id)
      await tick()
      const removed = f.client.getQueryCache().find({ queryKey: key, exact: true })!
      unsubscribeFirst()
      f.client.removeQueries({ queryKey: key, exact: true })
      if (!initial) f.client.setQueryData(key, safePage)
      const replacementObserver = new QueryObserver(f.client, { queryKey: key, staleTime: 0, queryFn: () =>
        ++inboxReads === 2 ? replacementRead.promise : recovered.promise })
      unsubscribeReplacement = replacementObserver.subscribe(() => {})
      const replacement = f.client.getQueryCache().find({ queryKey: key, exact: true })!
      assert.notEqual(replacement, removed)
      if (status === 200) targetRead.resolve({ message: restricted })
      else targetRead.reject(new ApiClientError('Earlier refusal', status === 403 ? 'FORBIDDEN' : 'MESSAGE_NOT_FOUND', status))
      old.resolve(envelope('paged', true))
      await tick()
      assert.equal(targetReads, 2)
      assert.equal(inboxReads, 2, 'the old target receipt cannot restart a replacement')
      assert.equal(replacement.state.fetchStatus, 'fetching')
      assertNoBody(replacement.state.data)
      if (status === 200) freshTarget.resolve({ message: restricted })
      else freshTarget.reject(new ApiClientError('Current refusal', status === 403 ? 'FORBIDDEN' : 'MESSAGE_NOT_FOUND', status))
      await pending
      replacementRead.resolve(envelope('paged', true))
      await tick()
      assertNoBody(replacement.state.data)
      assert.equal(inboxReads, 3, 'the accepted fresh proof permits one bounded owning recovery')
      recovered.resolve(safePage)
      await settled()
      assertNoBody(replacementObserver.getCurrentResult().data)
      assertUnrelated(replacementObserver.getCurrentResult().data)
      assert.equal(replacementObserver.getCurrentResult().isSuccess, true)
      assert.equal(inboxReads, 3)
    } finally { unsubscribeFirst(); unsubscribeReplacement(); f.close() }
  })
}

test('a paused inbox body read is cancelled and replaced before connection recovery', async () => {
  const f = seed()
  const key = previewKey('paged')
  const wasOnline = onlineManager.isOnline()
  const safePage = envelope('paged', false)
  let inboxReads = 0
  f.client.mount()
  onlineManager.setOnline(false)
  const observer = new QueryObserver(f.client, { queryKey: key, queryFn: async () => {
    inboxReads += 1; return safePage
  } })
  const unsubscribe = observer.subscribe(() => {})
  try {
    const query = f.client.getQueryCache().find({ queryKey: key, exact: true })!
    assert.equal(query.state.fetchStatus, 'paused')
    const earlier = query.promise!
    const earlierOutcome = earlier.then(() => false, (error: unknown) => isCancelledError(error))
    await refreshThreadMessage(f.client, api(() => result(200)), threadId, target.id)
    await tick()
    assert.notEqual(query.promise, earlier, 'recovery owns a new promise rather than resuming the old snapshot')
    assert.equal(await earlierOutcome, true)
    assert.equal(query.state.fetchStatus, 'paused')
    assert.equal(inboxReads, 0, 'neither paused request bypasses the offline owner')
    onlineManager.setOnline(true)
    await settled()
    assert.equal(inboxReads, 1, 'only the replacement read resumes')
    assert.equal(observer.getCurrentResult().isSuccess, true)
    assertNoBody(observer.getCurrentResult().data)
    assertUnrelated(observer.getCurrentResult().data)
  } finally { unsubscribe(); f.client.unmount(); f.close(); onlineManager.setOnline(wasOnline) }
})

for (const status of [200, 403]) {
  test(`a retired generation's late ${status} leaves the new generation's preview read intact`, async () => {
    const f = seed()
    const key = previewKey('paged')
    const oldPreview = Promise.withResolvers<ReturnType<typeof envelope>>()
    const currentPreview = Promise.withResolvers<ReturnType<typeof envelope>>()
    const oldTarget = Promise.withResolvers<{ message: ThreadMessageRecord }>()
    const safePage = envelope('paged', false)
    f.client.setQueryData(key, safePage)
    let inboxReads = 0
    const observer = new QueryObserver(f.client, { queryKey: key, staleTime: 0, queryFn: () => {
      inboxReads += 1; return oldPreview.promise
    } })
    const unsubscribe = observer.subscribe(() => {})
    try {
      const pending = refreshThreadMessage(f.client, api(() => oldTarget.promise), threadId, target.id)
      await tick()
      retireTeamContent()
      activateTeamContent({ ...identity, teamId: uid(600) })
      // The content provider owns cancellation/retirement at the generation
      // boundary. Reuse that public operation before this reader is re-enabled.
      await f.client.cancelQueries({}, { revert: false })
      f.client.removeQueries({ queryKey: threadKeys.messages(threadId) })
      f.client.removeQueries({ queryKey: threadKeys.message(threadId, target.id) })
      f.client.setQueryData(key, safePage)
      const currentData = f.client.getQueryData(key)
      observer.setOptions({ queryKey: key, staleTime: Infinity, queryFn: () => {
        inboxReads += 1; return currentPreview.promise
      } })
      const current = observer.refetch()
      assert.equal(inboxReads, 2)
      if (status === 200) oldTarget.resolve({ message: restricted })
      else oldTarget.reject(new ApiClientError('Retired refusal', 'FORBIDDEN', status))
      oldPreview.resolve(envelope('paged', true))
      await pending
      await tick()
      assert.equal(f.client.getQueryState(key)!.fetchStatus, 'fetching', 'the old result cannot cancel the new read')
      assert.equal(f.client.getQueryData(key), currentData)
      assertNoBody(currentData)
      assertUnrelated(currentData)
      assert.equal(inboxReads, 2, 'a retired result schedules no new recovery')
      currentPreview.resolve(safePage)
      await current
      assertNoBody(observer.getCurrentResult().data)
      assertUnrelated(observer.getCurrentResult().data)
    } finally { unsubscribe(); f.close() }
  })
}

test('three competing target receipts fall back without leaving an unknown pending inbox snapshot alive', async () => {
  const f = seed()
  const key = previewKey('paged')
  const old = Promise.withResolvers<ReturnType<typeof envelope>>()
  const fresh = Promise.withResolvers<ReturnType<typeof envelope>>()
  const safePage = envelope('paged', false)
  let inboxReads = 0
  const observer = new QueryObserver(f.client, { queryKey: key, queryFn: () =>
    ++inboxReads === 1 ? old.promise : fresh.promise })
  const unsubscribe = observer.subscribe(() => {})
  const canonicalHistory = pages(5)
  canonicalHistory.pages.at(-1)!.data = [restricted]
  let historyReads = 0
  const historyObserver = new QueryObserver<ThreadMessagePages>(f.client, {
    queryKey: threadKeys.messages(threadId), staleTime: Infinity,
    queryFn: async () => { historyReads += 1; return canonicalHistory },
  })
  const unsubscribeHistory = historyObserver.subscribe(() => {})
  let detailReads = 0
  const detailKey = threadKeys.message(threadId, target.id)
  const detailObserver = new QueryObserver(f.client, { queryKey: detailKey, staleTime: Infinity,
    queryFn: async () => { detailReads += 1; return { message: restricted } } })
  const unsubscribeDetail = detailObserver.subscribe(() => {})
  let targetReads = 0
  try {
    await refreshThreadMessage(f.client, api(async () => {
      targetReads += 1
      f.client.setQueryData(detailKey, { message: target })
      return { message: restricted }
    }), threadId, target.id)
    assert.equal(targetReads, 3, 'continuous newer cache receipts exhaust the bounded targeted budget')
    old.resolve(envelope('paged', true))
    await tick()
    assertNoBody(f.client.getQueryData(key))
    assert.equal(inboxReads, 2)
    assert.equal(historyReads, 1, 'the existing history owner reconciles once')
    assert.equal(detailReads, 1, 'the existing detail owner reconciles once')
    assertNoBody(historyObserver.getCurrentResult().data)
    assertNoBody(detailObserver.getCurrentResult().data)
    fresh.resolve(safePage)
    await settled()
    assertNoBody(observer.getCurrentResult().data)
    assertUnrelated(observer.getCurrentResult().data)
    assert.equal(inboxReads, 2)
  } finally { unsubscribeDetail(); unsubscribeHistory(); unsubscribe(); f.close() }
})
