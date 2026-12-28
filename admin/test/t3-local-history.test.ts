import assert from 'node:assert/strict'
import test from 'node:test'
import { addWorkPage, deferredWork, expandWork, prependPage, receivedT3Messages, refreshTimeline, type HistoryGap } from '../src/components/features/dev/t3-local-history'

const row = (ordinal: number, sourceThreadId = 'local') => ({
  position: ordinal % 2, sourceThreadId, sourceItemId: String(ordinal), item: { ordinal },
})

test('pages preserve T3 order and live text across overlapping refreshes and ignore stale responses', () => {
  const latest = { environmentId: 'e', bridgeReady: true, items: [row(3), row(4)],
    historyCursor: 'older', hasMoreHistory: true }
  const page = { items: [row(1), row(2), row(3)], nextCursor: null, hasMoreHistory: false }
  const all = prependPage(latest, 'older', page)
  assert.deepEqual(all.items.map(item => item.item.ordinal), [1, 2, 3, 4])
  assert.equal(prependPage(all, 'older', page), all)
  const moved = { ...latest, items: [row(4), row(5)], historyCursor: 'new' }
  const refreshed = refreshTimeline(all, moved)
  assert.deepEqual(refreshed.items.map(item => item.item.ordinal), [1, 2, 3, 4, 5])
  assert.equal(refreshed.historyCursor, null)
  assert.equal(refreshTimeline({ ...all, environmentId: 'other' }, moved), moved)
  assert.equal(refreshTimeline(all, { ...moved, bridgeReady: false }).items.length, 2)
})

test('work expands in its own range and follows its own cursor after conversation exhaustion', () => {
  const anchor = { ...row(2), item: { ordinal: 2, deferredWork: { cursor: 'work', lastOrdinal: 5 } } }
  const items = [row(1), anchor, row(6)]
  const first = addWorkPage({}, anchor, 'work', {
    items: [row(5), row(4), row(8), row(3, 'other')], nextCursor: 'again', hasMoreHistory: true,
  })
  const partial = expandWork(items, first)
  assert.equal(deferredWork(partial[1]!)?.cursor, 'again')
  const last = addWorkPage(first, anchor, 'again', {
    items: [row(2), row(3), row(4)], nextCursor: null, hasMoreHistory: false,
  })
  const expanded = expandWork(items, last)
  assert.deepEqual(expanded.map(item => item.item.ordinal), [1, 2, 3, 4, 5, 6])
  assert.equal(deferredWork(expanded[1]!), null)
})

test('a reconnect keeps visible items until the same environment catches up and never restores control', () => {
  const last = { environmentId: 'one', snapshotSequence: 8, bridgeReady: true, canSend: true,
    items: [row(1), row(2)], runtimeRequests: [{ id: 'a' }], hasMoreHistory: false }
  const waiting = { ...last, bridgeReady: false, bridgeError: 'offline', items: [] }
  for (const incoming of [waiting, { ...last, snapshotSequence: 7, items: [row(1)] }]) {
    const restored = refreshTimeline(last, incoming)
    assert.deepEqual(restored.items, last.items)
    assert.equal(restored.canSend, false)
    assert.deepEqual(restored.runtimeRequests, [])
  }
  assert.deepEqual(refreshTimeline(last, { ...waiting, environmentId: 'two' }).items, [])
})

test('a local send disappears on either form of its server echo, without hiding an identical later send', () => {
  const item = { ...row(1), item: { messageId: 'nessie-1' } }
  const received = receivedT3Messages([item], [{ id: 'nessie-2' }])
  assert.equal(received.has('nessie-1'), true)
  assert.equal(received.has('nessie-2'), true)
  assert.equal(received.has('nessie-3'), false)
})

test('disjoint live refresh preserves earlier rows and fills the gap before paging older history', () => {
  const previous = { environmentId: 'e', bridgeReady: true, items: [row(2), row(3)],
    historyCursor: 'oldest', hasMoreHistory: true, historyGaps: [] as HistoryGap[] }
  const moved = { ...previous, items: [row(7), row(8)], historyCursor: 'gap-start' }
  const split = refreshTimeline(previous, moved)
  assert.deepEqual(split.items.map(item => item.item.ordinal), [2, 3, 7, 8])

  const partial = prependPage(split, 'gap-start', {
    items: [row(5), row(6)], nextCursor: 'gap-end', hasMoreHistory: true,
  })
  assert.deepEqual(partial.items.map(item => item.item.ordinal), [2, 3, 5, 6, 7, 8])

  const complete = prependPage(partial, 'gap-end', {
    items: [row(2), row(3), row(4)], nextCursor: 'unused', hasMoreHistory: true,
  })
  assert.deepEqual(complete.items.map(item => item.item.ordinal), [2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(complete.historyGaps, [])
  assert.equal(complete.historyCursor, 'oldest')
})
