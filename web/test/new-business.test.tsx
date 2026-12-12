// The new-business page is read by someone deciding whether to write to us, so
// what it promises has to be what is delivered, and every way out of it has to
// lead to a person. These render the page and its doorway on the sales article.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'

import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import './support/catalogs'
import '../src/pages/registry'

import { linkTags } from '../src/i18n/link-tags'
import { Rich } from '../src/i18n/rich'
import { NewBusinessPage } from '../src/pages/new-business'
import { briefFiles, buyer, conversation } from '../src/pages/new-business/example'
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

test('the pictures are on disk, and say nothing a reader would need words for', () => {
  const html = render(<NewBusinessPage />)
  const pictures = [...html.matchAll(/<img [^>]*src="(\/media\/new-business\/[^"]+)"/g)].map(([, src]) => src)
  // The drawing under the title and one per example market; "Your business" has none.
  assert.equal(pictures.length, 6)
  for (const src of pictures) assert.ok(existsSync(new URL(`../public${src}`, import.meta.url)), src)
  assert.equal(count(html, '<img alt=""'), 6, 'each picture repeats the words beside it')
})

test('the funnel has a band for every step, narrowing to the meeting', () => {
  const html = render(<NewBusinessPage />)
  assert.equal(count(html, 'class="n-nb-funnel-row"'), copy.how.steps.length)
  for (const step of copy.how.steps) assert.ok(html.includes(`<p class="n-nb-stage">${step.stage}</p>`), step.stage)
})

test('the three weeks on the timeline are the three weeks the brief sums up', () => {
  const kinds = conversation.map(({ kind }) => kind)
  const tally = (kind: string) => kinds.filter((k) => k === kind).length
  // "Four emails and two texts over three weeks", and the meeting is booked on the last day.
  assert.match(copy.handover.brief.rows[2]?.text ?? '', /^Four emails and two texts over three weeks\./)
  assert.equal(tally('email'), 4)
  assert.equal(tally('text'), 2)
  assert.equal(kinds.at(-1), 'meeting')
  assert.equal(copy.handover.timeline.weeks.length, 3)
  assert.ok(conversation.every(({ day }) => day >= 1 && day <= 21), 'every day falls inside the three weeks')
  const html = render(<NewBusinessPage />)
  assert.equal(count(html, 'class="n-nb-event '), conversation.length)
})

test('the brief hands over a meeting that is ready: how to reach the buyer and the files to open', () => {
  const html = render(<NewBusinessPage />)
  const brief = html.slice(html.indexOf('class="n-nb-brief"'), html.indexOf('class="n-nb-brief-source"'))
  assert.ok(brief.includes(`<dt>${copy.handover.brief.contact}</dt>`))
  assert.ok(brief.includes(buyer.email) && brief.includes(buyer.phone))
  // Example details only: a reserved domain and the UK range kept for drama.
  assert.match(buyer.email, /@[\w.-]+\.example$/)
  assert.match(buyer.phone.replace(/\s/g, ''), /^\+447700900\d{3}$/)
  assert.equal(count(brief, 'class="n-nb-file"'), briefFiles.length)
  for (const { key } of briefFiles) assert.ok(brief.includes(copy.handover.brief.files[key]), key)
  // Drawn as files, not links: an example has nothing to download.
  assert.ok(!brief.includes('<a '), 'the brief links somewhere')
})
