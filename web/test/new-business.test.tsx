// The new-business page is read by someone deciding whether to write to us, so
// what it promises has to be what is delivered, and every way out of it has to
// lead to a person. These render the page and its doorway on the sales article.
import assert from 'node:assert/strict'
import test from 'node:test'

import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import './support/catalogs'
import '../src/pages/registry'

import { linkTags } from '../src/i18n/link-tags'
import { Rich } from '../src/i18n/rich'
import { NewBusinessPage } from '../src/pages/new-business'
import { englishCopy } from './support/catalogs'

const render = (page: ReactNode): string => renderToStaticMarkup(<MemoryRouter>{page}</MemoryRouter>)
const count = (html: string, part: string) => html.split(part).length - 1
const copy = englishCopy('newBusiness')

test('the title on the page is the title in the tab, one sentence to a line', () => {
  const html = render(<NewBusinessPage />)
  assert.equal(count(html, '<h1'), 1)
  assert.equal(copy.head.lines.join(' '), englishCopy('pageMeta').pages.newBusiness.title)
  for (const line of copy.head.lines) assert.ok(html.includes(`<span>${line} </span>`), line)
})

test('WhatsApp and phone calls are shown as coming, never among what the agents use today', () => {
  const html = render(<NewBusinessPage />)
  const channels = html.slice(html.indexOf('class="n-nb-channels"'), html.indexOf('id="handover"'))
  const soon = channels.indexOf(copy.how.channels.soon)
  assert.ok(soon > 0)
  const [today, coming] = [channels.slice(0, soon), channels.slice(soon)]
  for (const key of ['email', 'text', 'social'] as const) {
    assert.ok(today.includes(copy.how.channels[key]), `${key} is used today`)
    assert.ok(!coming.includes(copy.how.channels[key]), `${key} is not listed as coming`)
  }
  for (const key of ['whatsapp', 'calls'] as const) {
    assert.ok(coming.includes(copy.how.channels[key]), `${key} is coming`)
    assert.ok(!today.includes(copy.how.channels[key]), `${key} is not promised today`)
  }
  assert.equal(count(channels, 'n-nb-channel-soon'), 2)
})

test('every way out of the page leads to a person, and the example says it is one', () => {
  const html = render(<NewBusinessPage />)
  // The top, the reader's own card and the closing band.
  assert.equal(count(html, 'href="/contact"'), 3)
  assert.ok(html.includes('href="mailto:hello@nessie.works"'))
  assert.ok(html.includes('href="#how"') && html.includes('id="how"'))
  // The article that shows each step in detail is linked once, where the steps are, not at the foot of the page.
  assert.equal(count(html, 'href="/sales"'), 1)
  const steps = html.slice(html.indexOf('id="how"'), html.indexOf('id="handover"'))
  assert.ok(steps.includes('<p class="n-nb-detail">') && steps.includes('href="/sales"'), 'how a team runs it itself')
  assert.ok(html.includes('href="/eu"'), 'who builds Nessie')
  assert.ok(html.includes(`<p class="n-nb-example">${copy.handover.example}</p>`))
  // The worry the handover raises is answered before the example markets.
  assert.ok(html.indexOf('id="handover"') < html.indexOf('id="control"'))
  assert.ok(html.indexOf('id="control"') < html.indexOf('id="markets"'))
})

test('the sales article opens with a sentence that leads to the page', () => {
  // The article itself draws a product window this runner cannot, so the sentence is rendered as the article renders it.
  const html = render(<Rich tags={linkTags({ newBusiness: '/new-business' })} text={englishCopy('sales').managed} />)
  assert.equal(count(html, '<a href="/new-business"'), 1)
  assert.ok(!html.includes('&lt;'), 'a catalog tag reached the page as text')
})
