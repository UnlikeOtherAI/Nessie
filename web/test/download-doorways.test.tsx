// The download page is where an app is got, so every guide that begins with
// installing one leads there, and the docs home's Computers section starts
// with it. These render the pages and look for the card.
import assert from 'node:assert/strict'
import test from 'node:test'

import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import './support/catalogs'
// The registry first, as the site's own entry points load it: the pages it
// lists read it back when they are drawn.
import '../src/pages/registry'

import { DocsHomePage } from '../src/pages/docs-home'
import { ExecutorSetupPage } from '../src/pages/executor-setup'
import { ExecutorsPage } from '../src/pages/executors'
import { InstallationPage } from '../src/pages/installation'
import { englishCopy } from './support/catalogs'

const render = (page: ReactNode): string => renderToStaticMarkup(<MemoryRouter>{page}</MemoryRouter>)
const card = '<a class="n-docs-card" href="/download"'
const summary = englishCopy('pageMeta').pages.download.summary

test('the guides that begin with installing an app lead to the download page', () => {
  for (const [name, page] of [
    ['Install Nessie Computer', <ExecutorSetupPage key="setup" />],
    ['Nessie Computer', <ExecutorsPage key="computers" />],
    ['Enterprise hosting', <InstallationPage key="hosting" />],
  ] as const) {
    const html = render(page)
    assert.equal(html.split(card).length - 1, 1, `${name} has one download card`)
    assert.ok(html.includes('<strong>Download</strong>'), name)
  }
})

test('the docs home starts its Computers section with the download page, and no other section', () => {
  const html = render(<DocsHomePage />)
  assert.equal(html.split(card).length - 1, 1)
  const computers = html.slice(html.indexOf('id="docs-computers"'), html.indexOf('id="docs-connect"'))
  assert.ok(computers.includes(card))
  // Before the section's own guides.
  assert.ok(computers.indexOf(card) < computers.indexOf('href="/docs/executors"'))
  assert.ok(summary.length > 0 && computers.includes('Nessie Computer'))
})

test('the Nessie Computer guide shows emphasis as emphasis, never as its markup', () => {
  const html = render(<ExecutorsPage />)
  assert.ok(!html.includes('&lt;strong&gt;'), 'a catalog tag reached the page as text')
  assert.ok(html.includes('<strong>People</strong>'))
})
