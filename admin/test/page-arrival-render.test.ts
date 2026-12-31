import assert from 'node:assert/strict'
import test from 'node:test'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { PageArrival, usePageContentVisible } from '../src/components/shared/PageArrival.js'

// docs/standards/design-system.md → "Loading: a screen arrives once". The
// decisions behind the hold are unit-tested in page-arrival.test.ts.

// The production Vite transform injects the JSX runtime; node's tsx loader uses
// the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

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

test('a row waits for its enclosing page before it tries to take focus', () => {
  const Row = () => createElement('button', null, usePageContentVisible() ? 'shown' : 'waiting')
  assert.match(renderToStaticMarkup(createElement(Row)), />shown</)
  const client = new QueryClient()
  const markup = renderToStaticMarkup(createElement(
    QueryClientProvider,
    { client },
    createElement(PageArrival, null, createElement(Row)),
  ))
  assert.match(markup, />waiting</)
  client.clear()
})
