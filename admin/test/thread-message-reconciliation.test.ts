import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryObserver } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  cancelThreadReads, isThreadReadPresentationWithheld, isThreadReadReconciliationPending, requireThreadReads,
} from '../src/facades/threads/message-read-reconciliation'
import { reconcileThreadMessages, refreshThreadMessage, runThreadMessageMutation } from '../src/facades/threads/message-updates'
import { threadKeys } from '../src/facades/threads/keys'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import type { ThreadMessagePages } from '../src/facades/threads/queries'
import type { ThreadMessageRecord } from '../src/lib/api-client'
import { api, fixture, identity, pages, settled, threadId, tick, uid } from './thread-message-update-fixture'

const key = threadKeys.messages(threadId)
const history = () => {
  const original = pages(2)
  const canonical = pages(2)
  canonical.pages[0]!.data[0]!.content = 'Canonical unpublished writer update'
  return { original, canonical, target: original.pages[1]!.data[0]! }
}
const held = () => Promise.withResolvers<ThreadMessagePages>()
const assertCanonical = (value: unknown, canonical: ThreadMessagePages) => assert.deepEqual(value, canonical)

for (const empty of [false, true]) {
  test(`an earlier initial body read fills the feed but cannot discharge the fresh ${empty ? 'empty' : 'full'} read`, async () => {
    const f = fixture()
    const { original, canonical } = history()
    if (empty) canonical.pages = canonical.pages.map((page) => ({ ...page, data: [] }))
    const earlier = held(), fresh = held(), subsequent = held()
    let reads = 0
    const observer = new QueryObserver(f.client, { queryKey: key, queryFn: () =>
      [earlier.promise, fresh.promise, subsequent.promise][reads++]! })
    const unsubscribe = observer.subscribe(() => {})
    try {
      requireThreadReads(f.client, [observer.getCurrentQuery()], 'withhold')
      reconcileThreadMessages(f.client, threadId)
      await tick()
      assert.equal(reads, 1, 'an initial read remains available rather than leaving the feed empty')
      earlier.resolve(original)
      await settled()
      assertCanonical(f.client.getQueryData(key), original)
      assert.equal(reads, 2, 'the pre-completion result requires one genuinely fresh request')
      assert.equal(isThreadReadReconciliationPending(f.client, key), true)
      assert.equal(isThreadReadPresentationWithheld(f.client, key), true)
      fresh.resolve(canonical)
      await settled()
      assertCanonical(observer.getCurrentResult().data, canonical)
      assert.equal(isThreadReadReconciliationPending(f.client, key), false)
      assert.equal(isThreadReadPresentationWithheld(f.client, key), false)
      assert.equal(reads, 2)
      const pending = observer.refetch()
      await cancelThreadReads([f.client.getQueryCache().find({ queryKey: key, exact: true })!])
      await settled()
      assert.equal(reads, 3, 'fresh success discharged the obligation; cancellation schedules no extra request')
      subsequent.resolve(original)
      await pending
      assertCanonical(f.client.getQueryData(key), canonical)
    } finally { unsubscribe(); f.close() }
  })
}

test('a pre-completion refetch with cached data is replaced and cannot publish its older snapshot', async () => {
  const f = fixture()
  const { original, canonical } = history()
  f.client.setQueryData(key, original)
  const earlier = held(), fresh = held()
  let reads = 0
  const observer = new QueryObserver(f.client, { queryKey: key, queryFn: () =>
    ++reads === 1 ? earlier.promise : fresh.promise })
  const unsubscribe = observer.subscribe(() => {})
  const pending = observer.refetch()
  try {
    reconcileThreadMessages(f.client, threadId)
    await tick()
    assert.equal(reads, 2)
    earlier.resolve(original)
    await tick()
    assert.equal(f.client.getQueryState(key)!.fetchStatus, 'fetching')
    fresh.resolve(canonical)
    await pending
    await settled()
    assertCanonical(observer.getCurrentResult().data, canonical)
    assert.equal(reads, 2)
  } finally { unsubscribe(); f.close() }
})

for (const writer of ['manual', 'targeted'] as const) {
  test(`${writer} message updates cannot discharge required full-history coverage`, async () => {
    const f = fixture()
    const { original, canonical, target } = history()
    f.client.setQueryData(key, original)
    const earlier = held(), fresh = held()
    let reads = 0
    const observer = new QueryObserver(f.client, { queryKey: key, queryFn: () =>
      ++reads === 1 ? earlier.promise : fresh.promise })
    const unsubscribe = observer.subscribe(() => {})
    try {
      reconcileThreadMessages(f.client, threadId)
      await tick()
      assert.equal(reads, 1)
      if (writer === 'manual') {
        f.client.setQueryData(key, pages(2))
        await cancelThreadReads([f.client.getQueryCache().find({ queryKey: key, exact: true })!])
      } else {
        await refreshThreadMessage(f.client, api(async () => ({ message: { ...target, content: 'Targeted edit' } })),
          threadId, target.id)
      }
      await tick()
      assert.equal(reads, 2, 'required full coverage restarts independently of targeted cache publication')
      assert.equal(isThreadReadReconciliationPending(f.client, key), true)
      earlier.resolve(original)
      fresh.resolve(canonical)
      await settled()
      assertCanonical(observer.getCurrentResult().data, canonical)
      assert.equal(reads, 2)
    } finally { unsubscribe(); f.close() }
  })
}

test('a mutation-waiting targeted read cannot starve full completion coverage even while its GET hangs', async () => {
  const f = fixture()
  const { original, canonical, target } = history()
  f.client.setQueryData(key, original)
  const earlier = held(), fresh = held()
  const write = Promise.withResolvers<void>()
  const targetRead = Promise.withResolvers<{ message: ThreadMessageRecord }>()
  let reads = 0, targetReads = 0
  const observer = new QueryObserver(f.client, { queryKey: key, queryFn: () =>
    ++reads === 1 ? earlier.promise : fresh.promise })
  const unsubscribe = observer.subscribe(() => {})
  const mutation = runThreadMessageMutation(f.client, threadId, target.id, () => write.promise)
  const targeted = refreshThreadMessage(f.client, api(() => { targetReads += 1; return targetRead.promise }),
    threadId, target.id)
  try {
    await tick()
    assert.equal(targetReads, 0)
    reconcileThreadMessages(f.client, threadId)
    await tick()
    assert.equal(reads, 1)
    write.resolve()
    await mutation
    await settled()
    assert.equal(targetReads, 1)
    assert.equal(reads, 2)
    earlier.resolve(original)
    fresh.resolve(canonical)
    await settled()
    assertCanonical(observer.getCurrentResult().data, canonical)
    assert.deepEqual(observer.getCurrentResult().data!.pageParams, original.pageParams)
    assert.equal(reads, 2, 'the complete two-page fallback settles before the target GET')
  } finally {
    unsubscribe(); f.close(); write.resolve(); targetRead.resolve({ message: target })
    await mutation; await targeted
  }
})

for (const pending of [false, true]) {
  test(`a ${pending ? 'pending' : 'scheduled'} reconciliation cannot restart a same-key replacement Query`, async () => {
    const f = fixture()
    const { original, canonical } = history()
    f.client.setQueryData(key, original)
    const earlier = held()
    let reads = 0, replacementReads = 0
    const observer = new QueryObserver(f.client, { queryKey: key, queryFn: () => {
      reads += 1; return earlier.promise
    } })
    const unsubscribe = observer.subscribe(() => {})
    let unsubscribeReplacement = () => {}
    try {
      requireThreadReads(f.client, [observer.getCurrentQuery()], 'withhold')
      reconcileThreadMessages(f.client, threadId)
      if (pending) await tick()
      const removed = f.client.getQueryCache().find({ queryKey: key, exact: true })!
      unsubscribe()
      f.client.removeQueries({ queryKey: key, exact: true })
      f.client.setQueryData(key, canonical)
      const replacement = new QueryObserver(f.client, { queryKey: key, queryFn: async () => {
        replacementReads += 1; return canonical
      } })
      unsubscribeReplacement = replacement.subscribe(() => {})
      earlier.resolve(original)
      await cancelThreadReads([removed])
      await settled()
      assert.equal(reads, pending ? 1 : 0)
      assert.equal(replacementReads, 0)
      assert.equal(isThreadReadReconciliationPending(f.client, key), false)
      assert.equal(isThreadReadPresentationWithheld(f.client, key), false)
      assertCanonical(replacement.getCurrentResult().data, canonical)
      assert.equal(f.client.getQueryState(key)!.isInvalidated, false)
    } finally { unsubscribe(); unsubscribeReplacement(); f.close() }
  })
}

test('retiring a generation removes its obligation before a new generation starts the same Query', async () => {
  const f = fixture()
  const { original, canonical } = history()
  f.client.setQueryData(key, original)
  const earlier = held(), current = held()
  let reads = 0
  const observer = new QueryObserver(f.client, { queryKey: key, queryFn: () =>
    ++reads === 1 ? earlier.promise : current.promise })
  const unsubscribe = observer.subscribe(() => {})
  const snapshots: boolean[] = []
  const unsubscribeCache = f.client.getQueryCache().subscribe(() => {
    snapshots.push(isThreadReadReconciliationPending(f.client, key))
  })
  try {
    requireThreadReads(f.client, [observer.getCurrentQuery()], 'withhold')
    reconcileThreadMessages(f.client, threadId)
    await tick()
    assert.equal(snapshots.at(-1), true)
    retireTeamContent()
    assert.equal(snapshots.at(-1), false, 'abort publishes release before the next generation can reuse this Query')
    assert.equal(isThreadReadPresentationWithheld(f.client, key), false)
    activateTeamContent({ ...identity, teamId: uid(600) })
    await f.client.cancelQueries({}, { revert: false })
    f.client.setQueryData(key, canonical)
    const refetch = observer.refetch()
    assert.equal(reads, 2)
    earlier.resolve(original)
    await tick()
    assert.equal(reads, 2)
    assertCanonical(f.client.getQueryData(key), canonical)
    await cancelThreadReads([f.client.getQueryCache().find({ queryKey: key, exact: true })!])
    await settled()
    assert.equal(reads, 2, 'retired coverage cannot schedule work in the new generation')
    current.resolve(original)
    await refetch
    assertCanonical(f.client.getQueryData(key), canonical)
  } finally { unsubscribeCache(); unsubscribe(); f.close() }
})

test('duplicate completion reconciliations coalesce and a fresh full success stops further work', async () => {
  const f = fixture()
  const { original, canonical } = history()
  f.client.setQueryData(key, original)
  const fresh = held()
  let reads = 0
  const observer = new QueryObserver(f.client, { queryKey: key, queryFn: () => { reads += 1; return fresh.promise } })
  const unsubscribe = observer.subscribe(() => {})
  try {
    for (let index = 0; index < 3; index += 1) reconcileThreadMessages(f.client, threadId)
    await tick()
    assert.equal(reads, 1)
    fresh.resolve(canonical)
    await settled()
    assertCanonical(observer.getCurrentResult().data, canonical)
    await settled()
    assert.equal(reads, 1)
  } finally { unsubscribe(); f.close() }
})

for (const status of [403, 404, 503]) {
  test(`a fresh ${status} leaves required coverage stale without a timer retry loop`, async () => {
    const f = fixture()
    const { original, canonical } = history()
    f.client.setQueryData(key, original)
    const failure = held(), earlier = held(), fresh = held()
    let reads = 0
    const observer = new QueryObserver(f.client, { queryKey: key, queryFn: () =>
      [failure.promise, earlier.promise, fresh.promise][reads++]! })
    const unsubscribe = observer.subscribe(() => {})
    try {
      reconcileThreadMessages(f.client, threadId)
      await tick()
      failure.reject(new ApiClientError('Canonical full read failed', 'READ_FAILED', status))
      await settled()
      assert.equal(observer.getCurrentResult().isError, true)
      assert.equal(isThreadReadReconciliationPending(f.client, key), true)
      assert.equal(reads, 1, 'the existing owner controls retry, not a timer loop')
      f.client.setQueryData(key, original)
      const refetch = observer.refetch()
      await cancelThreadReads([f.client.getQueryCache().find({ queryKey: key, exact: true })!])
      await tick()
      assert.equal(reads, 3, 'failure and manual publication cannot discharge the required full read')
      earlier.resolve(original)
      fresh.resolve(canonical)
      await refetch
      await settled()
      assertCanonical(observer.getCurrentResult().data, canonical)
      assert.equal(isThreadReadReconciliationPending(f.client, key), false)
      assert.equal(reads, 3)
    } finally { unsubscribe(); f.close() }
  })
}

test('existing QueryCache subscribers observe pending and fresh-clear even when the Query was already stale', async () => {
  const f = fixture()
  const { original, canonical } = history()
  assert.equal(isThreadReadReconciliationPending(f.client, key), false)
  assert.equal(f.client.getQueryCache().getAll().length, 0, 'the pure selector creates no cache records')
  f.client.setQueryData(key, original)
  const query = f.client.getQueryCache().find({ queryKey: key, exact: true })!
  query.invalidate()
  const fresh = held()
  let reads = 0
  const observer = new QueryObserver(f.client, { queryKey: key, enabled: false,
    queryFn: () => { reads += 1; return fresh.promise } })
  const unsubscribe = observer.subscribe(() => {})
  const snapshots: boolean[] = []
  // Subscribe before the receipt's listener: final success alone would notify
  // this consumer before release, leaving it stuck behind the old snapshot.
  const unsubscribeCache = f.client.getQueryCache().subscribe(() => {
    snapshots.push(isThreadReadReconciliationPending(f.client, key))
  })
  try {
    reconcileThreadMessages(f.client, threadId)
    assert.equal(snapshots.at(-1), true, 'start is observable even when invalidation was already set')
    assert.equal(isThreadReadPresentationWithheld(f.client, key), false, 'ordinary completion retains valid visible data')
    await settled()
    assert.equal(reads, 0, 'covered readers stay disabled; the obligation does not invent a fetch')
    f.client.setQueryData(key, original)
    assert.equal(snapshots.at(-1), true, 'manual data cannot signal fresh full coverage')
    observer.setOptions({ queryKey: key, queryFn: () => { reads += 1; return fresh.promise } })
    assert.equal(reads, 1)
    assert.equal(snapshots.at(-1), true, 'reveal keeps the old body pending until the new full request succeeds')
    fresh.resolve(canonical)
    await settled()
    assert.equal(snapshots.at(-1), false, 'receipt clear publishes after its own listener releases')
    assertCanonical(observer.getCurrentResult().data, canonical)
    assert.equal(reads, 1)
  } finally { unsubscribeCache(); unsubscribe(); f.close() }
})

test('mark-only gap withholding is sticky across retain/manual/error until a fresh full success', async () => {
  const f = fixture()
  const { original, canonical } = history()
  f.client.setQueryData(key, original)
  const failure = held(), fresh = held()
  let reads = 0
  const observer = new QueryObserver(f.client, { queryKey: key, enabled: false,
    queryFn: () => ++reads === 1 ? failure.promise : fresh.promise })
  const unsubscribe = observer.subscribe(() => {})
  try {
    const query = observer.getCurrentQuery()
    requireThreadReads(f.client, [query])
    assert.equal(isThreadReadReconciliationPending(f.client, key), true)
    assert.equal(isThreadReadPresentationWithheld(f.client, key), false)
    requireThreadReads(f.client, [query], 'withhold')
    requireThreadReads(f.client, [query])
    reconcileThreadMessages(f.client, threadId)
    await settled()
    assert.equal(reads, 0, 'marking uses the existing owner; it adds no request while covered')
    f.client.setQueryData(key, original)
    assert.equal(isThreadReadPresentationWithheld(f.client, key), true, 'neither retain nor manual success downgrades a gap')
    observer.setOptions({ queryKey: key, queryFn: () => ++reads === 1 ? failure.promise : fresh.promise })
    failure.reject(new ApiClientError('Transient canonical failure', 'READ_FAILED', 503))
    await settled()
    assert.equal(isThreadReadPresentationWithheld(f.client, key), true)
    assert.equal(reads, 1, 'a failure retains the gap without a timer loop')
    const retry = observer.refetch()
    fresh.resolve(canonical)
    await retry
    assert.equal(isThreadReadReconciliationPending(f.client, key), false)
    assert.equal(isThreadReadPresentationWithheld(f.client, key), false)
    assertCanonical(observer.getCurrentResult().data, canonical)
    assert.equal(reads, 2)
  } finally { unsubscribe(); f.close() }
})
