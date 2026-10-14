import assert from 'node:assert/strict'
import test from 'node:test'

import {
  INTERNAL_EVENT_PAYLOAD_MAX_BYTES,
  NEWSLETTER_ACTIVITY_BOUNDS,
  NEWSLETTER_ACTIVITY_INTERNAL_EVENT,
  NEWSLETTER_ACTIVITY_TEXT,
  NewsletterActivityPayloadSchema,
  internalEventPayloadBytes,
} from '@nessie/schemas'

import {
  buildNewsletterActivityPayload,
  newsletterActivitySummary,
  type NewsletterActivityRead,
} from './follow-up-payload.js'

// What a follow-up wake carries (docs/standards/newsletter.md → "Follow-up"):
// bounded lists, text cut by characters, and people given up — openers first —
// until the payload fits inline, with `more` always saying who is not named.

const id = (index: number): string => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`

const personOf = (index: number, name: string) => ({
  recipientId: id(index),
  name,
  email: `person.${index}@example.test`,
  record: { provider: 'deepcrm' as const, recordId: `rec-${index}` },
})

const read = (input: Partial<NewsletterActivityRead> = {}): NewsletterActivityRead => ({
  campaign: { id: id(0), name: 'October news', subject: 'New beans', list: 'Regulars' },
  since: null,
  until: new Date('2026-10-01T09:30:00.000Z'),
  counts: { clicked: 0, opened: 0, unsubscribed: 0 },
  links: [],
  clicked: [],
  opened: [],
  unsubscribed: [],
  ...input,
})

test('a small batch is carried whole, and its summary names nobody', () => {
  const batch = read({
    since: new Date('2026-10-01T09:10:00.000Z'),
    counts: { clicked: 1, opened: 2, unsubscribed: 1 },
    links: [{ link: 2, label: 'Book a table', url: 'https://acme.example/book', clicks: 3 }],
    clicked: [{ ...personOf(1, 'Jana Nováková'), links: [2] }],
    opened: [personOf(2, 'Tomás Ó Briain'), personOf(3, 'Li Wei')],
    unsubscribed: [{ ...personOf(4, 'Ada Obi'), scope: 'all', reason: 'tooMany' }],
  })
  const payload = buildNewsletterActivityPayload(batch)
  assert.deepEqual(NewsletterActivityPayloadSchema.parse(payload), payload)
  assert.deepEqual(payload.more, { clicked: 0, opened: 0, unsubscribed: 0 })
  assert.deepEqual(payload.clicked, batch.clicked)
  assert.deepEqual([payload.since, payload.until], ['2026-10-01T09:10:00.000Z', '2026-10-01T09:30:00.000Z'])
  const summary = newsletterActivitySummary(batch)
  assert.deepEqual(NEWSLETTER_ACTIVITY_INTERNAL_EVENT.summarySchema.parse(summary), summary)
  assert.doesNotMatch(JSON.stringify(summary), /Jana|example\.test|rec-/)
})

test('every list stops at its bound, and `more` counts everybody past it', () => {
  const many = Array.from({ length: 60 }, (_, index) => personOf(index, `Person ${index}`))
  const payload = buildNewsletterActivityPayload(read({
    counts: { clicked: 400, opened: 5_000, unsubscribed: 90 },
    links: Array.from({ length: 30 }, (_, index) => ({
      link: index, label: `Link ${index}`, url: `https://acme.example/${index}`, clicks: 30 - index,
    })),
    // The link past the bound is not in the table, so nobody is said to have clicked it.
    clicked: many.map((person) => ({ ...person, links: [0, 25] })),
    opened: many,
    unsubscribed: many.map((person) => ({ ...person, scope: 'list' as const, reason: null })),
  }))
  assert.deepEqual(
    [payload.links.length, payload.clicked.length, payload.opened.length, payload.unsubscribed.length],
    [NEWSLETTER_ACTIVITY_BOUNDS.links, NEWSLETTER_ACTIVITY_BOUNDS.clicked, NEWSLETTER_ACTIVITY_BOUNDS.opened,
      NEWSLETTER_ACTIVITY_BOUNDS.unsubscribed],
  )
  assert.deepEqual(payload.links.map((link) => link.link), Array.from({ length: 20 }, (_, index) => index))
  assert.deepEqual(payload.more, {
    clicked: 400 - NEWSLETTER_ACTIVITY_BOUNDS.clicked,
    opened: 5_000 - NEWSLETTER_ACTIVITY_BOUNDS.opened,
    unsubscribed: 90 - NEWSLETTER_ACTIVITY_BOUNDS.unsubscribed,
  })
  assert.deepEqual(payload.clicked[0]?.links, [0])
  assert.deepEqual(NewsletterActivityPayloadSchema.parse(payload), payload)
})

test('long text is cut to its limit and never through a character, whatever the script', () => {
  const payload = buildNewsletterActivityPayload(read({
    campaign: { id: id(0), name: 'ž'.repeat(500), subject: '豆'.repeat(500), list: '😀'.repeat(500) },
    counts: { clicked: 1, opened: 0, unsubscribed: 0 },
    links: [{ link: 0, label: 'Ж'.repeat(500), url: `https://acme.example/${'q'.repeat(3_000)}`, clicks: 1 }],
    clicked: [{ ...personOf(1, '😀'.repeat(500)), links: [0] }],
  }))
  assert.deepEqual(NewsletterActivityPayloadSchema.parse(payload), payload)
  const name = payload.clicked[0]?.name ?? ''
  // Whole characters and the mark that says it was cut: never half an emoji.
  assert.match(name, /^(😀){59}…$/u)
  assert.equal(payload.links[0]?.url.length, NEWSLETTER_ACTIVITY_TEXT.url)
  assert.equal(payload.campaign.name.length, 120)
})

test('a batch too large to carry gives up openers first, then leavers, then clickers, and still fits', () => {
  // Every field at its longest, in a script that costs four bytes a character.
  const heavy = (index: number) => ({
    recipientId: id(index),
    name: '😀'.repeat(NEWSLETTER_ACTIVITY_TEXT.name / 2),
    email: `${'é'.repeat(NEWSLETTER_ACTIVITY_TEXT.email - 20)}${index}@example.test`,
    record: { provider: 'hubspot' as const, recordId: '記'.repeat(NEWSLETTER_ACTIVITY_TEXT.recordId) },
  })
  const people = Array.from({ length: 30 }, (_, index) => heavy(index))
  const batch = read({
    counts: { clicked: 30, opened: 30, unsubscribed: 30 },
    links: Array.from({ length: 20 }, (_, index) => ({
      link: index, label: '豆'.repeat(NEWSLETTER_ACTIVITY_TEXT.label), url: `https://acme.example/${'é'.repeat(260)}`, clicks: 1,
    })),
    clicked: people.map((person) => ({ ...person, links: [0, 1, 2] })),
    opened: people,
    unsubscribed: people.map((person) => ({ ...person, scope: 'all' as const, reason: 'other' as const })),
  })
  const payload = buildNewsletterActivityPayload(batch)
  assert.ok(internalEventPayloadBytes(payload) <= INTERNAL_EVENT_PAYLOAD_MAX_BYTES, `${internalEventPayloadBytes(payload)} bytes`)
  assert.deepEqual(NewsletterActivityPayloadSchema.parse(payload), payload)
  // Long addresses keep to their share, most clicked first, so there is room for people.
  assert.ok(payload.links.length > 0 && payload.links.length < 20)
  assert.ok(internalEventPayloadBytes(payload.links) <= INTERNAL_EVENT_PAYLOAD_MAX_BYTES / 4)
  assert.deepEqual(payload.links.map((link) => link.link), payload.links.map((_, index) => index))
  // Clickers are the last to go: while one is named, nobody who only opened or left is.
  assert.deepEqual([payload.opened.length, payload.unsubscribed.length], [0, 0])
  assert.ok(payload.clicked.length > 0)
  // Nobody is said to have clicked a link the table no longer names.
  const listed = new Set(payload.links.map((link) => link.link))
  assert.ok(payload.clicked.every((person) => person.links.every((link) => listed.has(link))))
  assert.deepEqual(payload.more, { clicked: 30 - payload.clicked.length, opened: 30, unsubscribed: 30 })
  assert.deepEqual(payload.counts, batch.counts)

  // Under a limit nobody fits in, it still answers: the campaign, the counts and who is not named.
  const bare = buildNewsletterActivityPayload(batch, 600)
  assert.deepEqual([bare.links, bare.clicked, bare.opened, bare.unsubscribed], [[], [], [], []])
  assert.deepEqual(bare.more, { clicked: 30, opened: 30, unsubscribed: 30 })
})
