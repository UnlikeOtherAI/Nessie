import assert from 'node:assert/strict'
import test from 'node:test'

import { QueryClient } from '@tanstack/react-query'

import {
  firstReadsInFlight,
  isFirstRead,
  mayHaveFirstReads,
  placeholderHandedOver,
  recordPlaceholderLeft,
} from '../src/components/shared/PageArrival.js'

// docs/standards/design-system.md → "Loading: a screen arrives once".

const never = () => new Promise<never>(() => {})

const queryNamed = (client: QueryClient, key: string) => {
  const query = client.getQueryCache().find({ queryKey: [key] })
  assert.ok(query, `query ${key} exists`)
  return query
}

test('only a read with no answer yet holds a screen; a refresh of shown data never does', () => {
  const client = new QueryClient()
  void client.prefetchQuery({ queryFn: never, queryKey: ['first'] })
  client.setQueryData(['refreshing'], { rows: 3 })
  void client.prefetchQuery({ queryFn: never, queryKey: ['refreshing'], staleTime: 0 })
  // Built by a render but never fetched: a disabled read.
  client.getQueryCache().build(client, { queryKey: ['disabled'] })

  assert.equal(isFirstRead(queryNamed(client, 'first')), true)
  assert.equal(queryNamed(client, 'refreshing').state.fetchStatus, 'fetching')
  assert.equal(isFirstRead(queryNamed(client, 'refreshing')), false)
  assert.equal(isFirstRead(queryNamed(client, 'disabled')), false)
  assert.equal(firstReadsInFlight(client), 1)
  client.clear()
})

test('a body whose reads are all cached shows on its first frame', () => {
  const client = new QueryClient()
  client.setQueryData(['cached'], ['a', 'b'])
  const before = new Set(client.getQueryCache().getAll().map((query) => query.queryHash))
  // The render asks again for the cached read: nothing new without data.
  client.getQueryCache().build(client, { queryKey: ['cached'] })
  assert.equal(mayHaveFirstReads(client, before), false)
  client.clear()
})

test('a body that built a read without an answer may wait, and so does one opened mid-prewarm', () => {
  const client = new QueryClient()
  const before = new Set(client.getQueryCache().getAll().map((query) => query.queryHash))
  client.getQueryCache().build(client, { queryKey: ['new-in-this-render'] })
  assert.equal(mayHaveFirstReads(client, before), true)

  // A row prewarmed on pointerdown started the destination's read before the
  // screen rendered: it predates the body, but the body still waits for it.
  const prewarmed = new QueryClient()
  void prewarmed.prefetchQuery({ queryFn: never, queryKey: ['prewarmed'] })
  const snapshot = new Set(prewarmed.getQueryCache().getAll().map((query) => query.queryHash))
  assert.equal(mayHaveFirstReads(prewarmed, snapshot), true)
  client.clear()
  prewarmed.clear()
})

test('a read the screen already draws from a saved projection never holds it', () => {
  const client = new QueryClient()
  const before = new Set(client.getQueryCache().getAll().map((query) => query.queryHash))
  // The canonical read stays empty until the live answer, by design.
  void client.prefetchQuery({ queryFn: never, queryKey: ['space', 's1'] })
  // Its saved projection, restored from the device, names it.
  client.getQueryCache().build(client, {
    meta: { savedReadSource: ['space', 's1'] },
    queryKey: ['space', 's1', 'navigation'],
  })
  client.setQueryData(['space', 's1', 'navigation'], { name: 'Design' })

  const canonical = client.getQueryCache().find({ exact: true, queryKey: ['space', 's1'] })
  assert.ok(canonical)
  assert.equal(isFirstRead(canonical), true)
  assert.equal(firstReadsInFlight(client), 0)
  assert.equal(mayHaveFirstReads(client, before), false)

  // With nothing saved, the same canonical read holds the screen as usual.
  client.removeQueries({ exact: true, queryKey: ['space', 's1', 'navigation'] })
  assert.equal(firstReadsInFlight(client), 1)
  client.clear()
})

test('a placeholder hands over only within its own commit and only once it has been seen', () => {
  recordPlaceholderLeft(1_000, 1_400)
  assert.equal(placeholderHandedOver(1_410), 1_000, 'removed in this commit after 400 ms on screen')
  assert.equal(placeholderHandedOver(1_600), null, 'a later mount is a new wait')
  recordPlaceholderLeft(2_000, 2_040)
  assert.equal(placeholderHandedOver(2_045), null, 'drawn 40 ms before it left: never seen')
  // Two placeholders leaving one commit hand over the earlier draw time.
  recordPlaceholderLeft(3_000, 3_500)
  recordPlaceholderLeft(3_300, 3_501)
  assert.equal(placeholderHandedOver(3_505), 3_000)
})
