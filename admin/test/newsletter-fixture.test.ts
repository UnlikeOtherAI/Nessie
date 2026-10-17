import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NewsletterAudienceSchema,
  NewsletterCampaignReportSchema,
  NewsletterCampaignSchema,
  NewsletterCampaignSummarySchema,
  NewsletterRecipientPageSchema,
  NewsletterRecordStandingSchema,
  NewsletterSettingsSchema,
  NewsletterTemplateSchema,
} from '@nessie/schemas'

import { CAMPAIGN, LIST, LISTS, SETTINGS, TEMPLATES, campaigns, goingOut, reportFor } from '../e2e/newsletter/mock-data'
import { recipientPage, recipientsFor } from '../e2e/newsletter/mock-recipients'
import { createState, readAudience, settledAudience, summaryOf } from '../e2e/newsletter/mock-state'
import { recipientFilterCounts } from '../src/components/features/comms/newsletter/newsletter-model'

// The fixture's mocked API (admin/e2e/newsletter) is only worth its pictures if what it
// answers is what the contract allows: these hold its dataset to the contract's own schemas.

test('every seeded row is one the contract allows', () => {
  for (const campaign of [...campaigns(), goingOut(null), goingOut({ reason: 'providerLimit', until: '2026-10-13T10:12:00.000Z' })]) {
    NewsletterCampaignSchema.parse(campaign)
    NewsletterCampaignSummarySchema.parse(summaryOf(campaign))
    if (campaign.status === 'sent') {
      const list = LISTS.find((row) => row.id === campaign.listId) ?? null
      NewsletterCampaignReportSchema.parse(reportFor(campaign, list))
    }
  }
  NewsletterSettingsSchema.parse(SETTINGS)
  for (const template of TEMPLATES) NewsletterTemplateSchema.parse(template)
  NewsletterRecordStandingSchema.parse(createState(new Set()).standing)
})

test('a campaign’s recipients come in exactly the numbers its counts state, a page at a time', () => {
  const october = campaigns().find((campaign) => campaign.id === CAMPAIGN.october)!
  const rows = recipientsFor(october)
  const strip = recipientFilterCounts(october.counts!)
  const total = (filter: Parameters<typeof recipientPage>[1]['filter']) =>
    recipientPage(rows, { filter, limit: 50 }).meta.total
  assert.equal(total('all'), strip.all)
  assert.equal(total('opened'), strip.opened)
  assert.equal(total('clicked'), strip.clicked)
  assert.equal(total('bounced'), strip.bounced)
  assert.equal(total('unsubscribed'), strip.unsubscribed)
  assert.equal(total('unopened'), strip.unopened)
  assert.ok(rows.some((row) => row.outcome === 'unsubscribed' && row.opens > 0),
    'filters are facts: somebody who opened and then left is under Opened and Unsubscribed both')
  assert.equal(rows.filter((row) => row.outcome === 'failed').length, october.counts!.failed)
  assert.deepEqual(rows.map((row) => row.email), rows.map((row) => row.email).sort((a, b) => a.localeCompare(b)),
    'listed by email address')
  assert.deepEqual(recipientsFor(october), rows, 'the same campaign draws the same people')

  const first = NewsletterRecipientPageSchema.parse(recipientPage(rows, { filter: 'all', limit: 50 }))
  assert.equal(first.rows.length, 50)
  assert.equal(first.meta.hasMore, true)
  const second = recipientPage(rows, { cursor: first.meta.nextCursor ?? undefined, filter: 'all', limit: 50 })
  assert.notEqual(second.rows[0]?.id, first.rows[0]?.id)
  assert.equal(recipientPage(rows, { filter: 'all', limit: 50, q: 'no such person' }).meta.total, 0)
})

test('an audience is read a slice a request, and only one read to the end admits a send', () => {
  const state = createState(new Set())
  const draft = state.campaigns.find((campaign) => campaign.id === CAMPAIGN.readyDraft)!
  assert.equal(settledAudience(state, draft), null, 'nothing has been read yet')
  const first = NewsletterAudienceSchema.parse(readAudience(state, draft, true, false))
  assert.deepEqual([first.state, first.looked, first.total], ['resolving', 700, 1840])
  assert.equal(readAudience(state, draft, false, false)?.state, 'resolving')
  const last = NewsletterAudienceSchema.parse(readAudience(state, draft, false, false))
  assert.deepEqual([last.state, last.looked, last.recipients], ['ready', 1840, 1810])
  assert.equal(settledAudience(state, draft)?.recipients, 1810)
  assert.equal(readAudience(state, draft, true, false)?.looked, 700, 'starting over reads from the top')

  const empty = createState(new Set(['empty-list']))
  const nobody = empty.campaigns.find((campaign) => campaign.id === CAMPAIGN.readyDraft)!
  assert.equal(nobody.listId, LIST.tradeFair)
  assert.deepEqual(readAudience(empty, nobody, true, false),
    {
      looked: 0, recipients: 0,
      skipped: { bounced: 0, declined: 0, duplicate: 0, noEmail: 0, notConfirmed: 0, unreadable: 0, unsubscribed: 0 },
      state: 'ready', total: 0,
    })
})
