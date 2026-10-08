import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { initializeLocalization } from '../src/i18n/i18n.js'
import { PaginationFooter } from '../src/components/shared/PaginationFooter.js'

await initializeLocalization()

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

type Props = Parameters<typeof PaginationFooter>[0]

const render = (props: Partial<Props> = {}): string =>
  renderToStaticMarkup(
    createElement(PaginationFooter, {
      canNext: true,
      canPrevious: true,
      label: '26–50 of 134',
      onPageChange: () => {},
      onPageSizeChange: () => {},
      page: 1,
      pageCount: 6,
      pageSize: 25,
      ...props,
    }),
  )

test('the strip states the current position between Previous and Next', () => {
  const markup = render()
  const previous = markup.indexOf('Previous')
  const position = markup.indexOf('Page 2 of 6')
  const next = markup.indexOf('Next')
  assert.ok(previous < position && position < next, markup)
})

test('the shared layout keeps its rule, range label, and responsive spacing', () => {
  const markup = render()
  assert.match(
    markup,
    /flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-\[color:var\(--sep\)\] py-3/,
  )
  assert.match(markup, /text-xs tabular-nums text-\[color:var\(--tx3\)\]">26–50 of 134<\/span>/)
  assert.match(render({ className: 'px-6' }), /border-\[color:var\(--sep\)\] py-3 px-6"/)
})

test('both navigation buttons retain independent disabled states', () => {
  const noPrevious = render({ canPrevious: false })
  assert.match(noPrevious, /disabled=""[^>]*>Previous/)
  assert.doesNotMatch(noPrevious, /disabled=""[^>]*>Next/)

  const noNext = render({ canNext: false })
  assert.match(noNext, /disabled=""[^>]*>Next/)
  assert.doesNotMatch(noNext, /disabled=""[^>]*>Previous/)
})

test('the controls use zero-based caller pages but speak one-based position', () => {
  const source = readFileSync(fileURLToPath(new URL('../src/components/shared/PaginationFooter.tsx', import.meta.url)), 'utf8')
  assert.match(source, /onClick=\{\(\) => onPageChange\(page - 1\)\}/)
  assert.match(source, /onClick=\{\(\) => onPageChange\(page \+ 1\)\}/)
  assert.match(source, /t\('pagination\.pageOf', \{ page: page \+ 1, total: pageCount \}\)/)
})

test('every pager has the one accessible Items per page picker', () => {
  const markup = render()
  assert.match(markup, /Items per page/)
  assert.match(markup, /aria-label="Items per page"/)
  for (const size of [10, 25, 50, 100]) {
    assert.match(markup, new RegExp(`<option value="${size}"`))
  }
  assert.match(markup, /<option value="25" selected="">25<\/option>/)
})

test('hiding on a single page is opt-in but preserves a stale page\'s return path', () => {
  assert.equal(render({
    canNext: false,
    canPrevious: false,
    hideWhenSinglePage: true,
    page: 0,
    pageCount: 1,
  }), '')
  assert.match(render({ hideWhenSinglePage: true, page: 1, pageCount: 1 }), /Previous/)
  assert.match(render({ pageCount: 1 }), /Items per page/)
})

test('a list that fits on one page draws no pager, unless its size was widened', () => {
  const onePage = { canNext: false, canPrevious: false, label: '1–2 of 2', page: 0, pageCount: 1 }
  assert.equal(render(onePage), '')
  assert.equal(render({ ...onePage, pageSize: 10 }), '')
  assert.match(render({ ...onePage, pageSize: 100 }), /Items per page/)
})
