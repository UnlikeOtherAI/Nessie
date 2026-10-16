import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryObserver } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { ThreadActivityResponseSchema } from '@nessie/schemas'
import { refreshThreadMessage } from '../src/facades/threads/message-updates'
import { threadKeys } from '../src/facades/threads/keys'
import { paginationKeys } from '../src/lib/query-keys'
import type { ThreadMessageRecord } from '../src/lib/api-client'
import { api, fixture, message, pages, settled, threadId, tick, uid } from './thread-message-update-fixture'

const canary = 'Earlier readable inbox body must not return'
const target = message(1, { content: canary })
const restricted = message(1, { content: '', restricted: true, reactions: [] })
const projection = (withTarget: boolean) => ThreadActivityResponseSchema.parse({
  items: withTarget ? [{ rootMessageId: target.id, threadId, threadTitle: null, threadAgentId: null,
    channelId: uid(90), channelLabel: 'Entitled room', root: target, recentReplies: [],
    latestReply: { id: uid(91), content: canary, createdAt: target.createdAt }, replyCount: 1, unread: true }] : [],
  unreadTotal: withTarget ? 1 : 0, hasMore: false,
})
const envelope = (shape: 'paged' | 'infinite', withTarget: boolean) => shape === 'paged'
  ? { data: projection(withTarget), meta: { hasMore: false, nextCursor: null, prevCursor: null } }
  : { pages: [projection(withTarget)], pageParams: [undefined] }
const previewKey = (shape: 'paged' | 'infinite') => shape === 'paged'
  ? paginationKeys.page(threadKeys.activity(false), '', undefined, 'forward', 25) : threadKeys.activity(false)
const result = (status: number): Promise<{ message: ThreadMessageRecord }> => status === 200
  ? Promise.resolve({ message: restricted })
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

for (const shape of ['paged', 'infinite'] as const) for (const initial of [true, false]) {
  for (const status of [200, 403, 404]) {
    test(`${status} cancels a held ${initial ? 'initial' : 'nonmatching refetch'} ${shape} inbox body`, async () => {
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
          targetReads += 1; return result(status)
        }), threadId, target.id)
        assertNoBody(f.client.getQueryData(key))
        if (!initial) assert.equal(f.client.getQueryData(key), safePage, 'unaffected cached rows stay visible')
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
      assert.equal(replacementObserver.getCurrentResult().isSuccess, true)
      assert.equal(inboxReads, 3)
    } finally { unsubscribeFirst(); unsubscribeReplacement(); f.close() }
  })
}
