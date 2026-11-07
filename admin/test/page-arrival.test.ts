import assert from 'node:assert/strict'
import test from 'node:test'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  firstReadsInFlight,
  isFirstRead,
  mayHaveFirstReads,
  PageArrival,
} from '../src/components/shared/PageArrival.js'

// docs/standards/design-system.md → "Loading: a screen arrives once".

// The production Vite transform injects the JSX runtime; node's tsx loader uses
// the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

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

test('the body is laid out but held, and announced busy, until layout decides', () => {
  const client = new QueryClient()
  const markup = renderToStaticMarkup(createElement(
    QueryClientProvider,
    { client },
    createElement(PageArrival, null, createElement('p', null, 'Members')),
  ))
  // The content is in the document from the first render, so its reads start
  // at once; the wrapper's phase is what keeps it unpainted.
  assert.match(markup, /data-arrival="deciding"/)
  assert.match(markup, /aria-busy="true"/)
  assert.match(markup, /<div class="page-arrival-content"><p>Members<\/p><\/div>/)
  client.clear()
})
