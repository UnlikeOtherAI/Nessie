import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import type { TFunction } from 'i18next'
import {
  newsletterDelivered,
  type NewsletterCampaignCounts,
  type NewsletterCampaignSummary,
} from '@nessie/schemas'

import { newsletterErrorCode } from '../src/components/features/comms/newsletter/newsletter-errors'
import { statusSentence, usualSendHour } from '../src/components/features/comms/newsletter/newsletter-format'
import {
  averageRates,
  bounceRate,
  clickRate,
  compareToAverage,
  matchesFilter,
  matchesSearch,
  openRate,
  pastCampaignChoice,
  recipientFilterCounts,
  resendCount,
  sendingShare,
  settledCounts,
  skippedReasons,
  skippedTotal,
  sortCampaigns,
  subscriberAlertUpdate,
  unsubscribeRate,
} from '../src/components/features/comms/newsletter/newsletter-model'

test('subscriber alerts can be turned off or emailed after losing access to the sender', () => {
  const saved = {
    agentId: 'previous', agentUnavailable: true, cadence: 'weekly', channel: 'notification',
    emailUnavailable: false, timezone: 'Europe/Prague',
  } as const
  const zone = 'Europe/London'
  for (const channel of ['email', 'off'] as const) {
    assert.deepEqual(subscriberAlertUpdate(saved, { channel }, zone), {
      agentId: null, channel, cadence: saved.cadence, timezone: zone,
    })
    assert.equal(subscriberAlertUpdate({ ...saved, agentUnavailable: false }, { channel }, zone).agentId, 'previous')
    assert.equal(subscriberAlertUpdate({ ...saved, channel }, { channel: 'notification' }, zone).agentId, null)
  }
  assert.equal(subscriberAlertUpdate(saved, { agentId: 'replacement' }, zone).agentId, 'replacement')
  assert.equal(subscriberAlertUpdate(saved, { cadence: 'daily' }, zone).agentId, 'previous',
    'changing frequency alone never starts delivery from a different sender')
})

// docs/standards/newsletter.md; the contract is `@nessie/schemas` `newsletter.ts`.

const counts = (fields: Partial<NewsletterCampaignCounts> = {}): NewsletterCampaignCounts => ({
  bounced: 0, clicked: 0, failed: 0, opened: 0, recipients: 0, sent: 0, unsubscribedAll: 0, unsubscribedList: 0,
  ...fields,
})

const campaign = (fields: Partial<NewsletterCampaignSummary> = {}): NewsletterCampaignSummary => ({
  agentId: null, completedAt: null, contentRevision: 1, counts: null, createdAt: '2026-10-01T00:00:00.000Z', fromName: '',
  hasContent: false, id: '30000000-0000-4000-8000-000000000001', listId: null, name: 'Draft', paused: null,
  previewText: '', resend: null, scheduledFor: null, sender: null, sentAt: null, status: 'draft', subject: '',
  updatedAt: '2026-10-01T00:00:00.000Z', ...fields,
})

test('the first past email loads with the list and a refresh cannot silently change the chosen email', () => {
  const first = campaign({ hasContent: true })
  const second = campaign({ hasContent: true, id: '30000000-0000-4000-8000-000000000002' })
  assert.deepEqual(pastCampaignChoice([], ''), { id: '', missing: false })
  assert.deepEqual(pastCampaignChoice([first, second], ''), { id: first.id, missing: false })
  assert.deepEqual(pastCampaignChoice([second, first], first.id), { id: first.id, missing: false })
  assert.deepEqual(pastCampaignChoice([second], first.id), { id: second.id, missing: true })
  assert.deepEqual(pastCampaignChoice([], first.id), { id: '', missing: true })
})

const october = counts({
  bounced: 20, clicked: 100, failed: 2, opened: 800, recipients: 1802, sent: 1800, unsubscribedAll: 2,
  unsubscribedList: 3,
})

test('every rate is a share of delivered emails; bounces are a share of what the mail server took', () => {
  assert.equal(newsletterDelivered(october), 1780)
  assert.equal(openRate(october), 800 / 1780)
  assert.equal(clickRate(october), 100 / 1780)
  assert.equal(unsubscribeRate(october), 5 / 1780)
  assert.equal(bounceRate(october), 20 / 1800)
  assert.equal(openRate(counts()), 0, 'nothing delivered is no rate, not a division by zero')
})

test('performance gives each campaign with deliveries equal weight, regardless of list size', () => {
  const small = counts({ recipients: 10, sent: 10, opened: 8, clicked: 2, unsubscribedList: 1 })
  assert.ok(small.opened < october.opened && openRate(small) > openRate(october))
  const averages = averageRates([small, october].map(row => campaign({ counts: row, status: 'sent' })))
  assert.deepEqual(averages, {
    open: (8 / 10 + 800 / 1780) / 2,
    click: (2 / 10 + 100 / 1780) / 2,
    unsubscribe: (1 / 10 + 5 / 1780) / 2,
  })
})

test('a campaign still going out has no numbers to judge', () => {
  assert.equal(settledCounts(campaign({ counts: october, status: 'sending' })), null)
  assert.equal(settledCounts(campaign({ counts: october, status: 'sent' })), october)
  const average = averageRates([
    campaign({ counts: october, status: 'sent' }),
    campaign({ counts: counts({ opened: 0, recipients: 400, sent: 100 }), status: 'sending' }),
    campaign({ counts: counts({ recipients: 10 }), status: 'sent' }),
  ])
  assert.equal(average.open, 800 / 1780, 'the one going out and the one nothing was delivered of do not pull the average')
})

test('the home strip: Sent holds a campaign still sending; newest first by its moment', () => {
  assert.equal(matchesFilter(campaign({ status: 'sending' }), 'sent'), true)
  assert.equal(matchesFilter(campaign({ status: 'scheduled' }), 'sent'), false)
  assert.equal(matchesFilter(campaign(), 'all'), true)
  assert.equal(matchesSearch(campaign({ name: 'October hours', subject: 'New opening hours' }), ' OPENING '), true)
  assert.equal(matchesSearch(campaign({ name: 'October hours' }), 'november'), false)
  const sorted = sortCampaigns([
    campaign({ id: 'a', sentAt: '2026-09-14T07:30:00.000Z', status: 'sent' }),
    campaign({ id: 'b', scheduledFor: '2026-10-15T07:30:00.000Z', status: 'scheduled' }),
    campaign({ id: 'c', updatedAt: '2026-10-12T15:20:00.000Z' }),
  ])
  assert.deepEqual(sorted.map((row) => row.id), ['b', 'c', 'a'], 'a scheduled campaign sorts by when it goes')
})

test('a resend reaches the people who joined since, the people who did not open, or both', () => {
  const audience = { newPeople: 10, unopened: 980 }
  assert.equal(resendCount(audience, { newPeople: true, unopened: false }), 10)
  assert.equal(resendCount(audience, { newPeople: true, unopened: true }), 990)
  assert.equal(resendCount(audience, { newPeople: false, unopened: false }), 0)
})

test('the recipients strip counts the whole send, with Opened including Clicked', () => {
  assert.deepEqual(recipientFilterCounts(october), {
    all: 1802, bounced: 20, clicked: 100, opened: 800, unopened: 980, unsubscribed: 5,
  })
})

test('a campaign is above or below the team average only by a clear margin', () => {
  assert.equal(compareToAverage(0.5, 0.4), 'above')
  assert.equal(compareToAverage(0.3, 0.4), 'below')
  assert.equal(compareToAverage(0.42, 0.4), 'typical')
  assert.equal(compareToAverage(0.5, 0), 'typical', 'no average yet means no verdict')
})

test('the people left out are listed by reason, their own choice first, and only the reasons that happened', () => {
  // Unsubscribing and declining marketing are the person's own choices, so they lead.
  const skipped = { bounced: 6, declined: 2, duplicate: 0, noEmail: 3, unreadable: 1, unsubscribed: 17 }
  assert.equal(skippedTotal(skipped), 29)
  assert.deepEqual(skippedReasons(skipped), [
    { count: 17, reason: 'unsubscribed' }, { count: 2, reason: 'declined' }, { count: 6, reason: 'bounced' },
    { count: 3, reason: 'noEmail' }, { count: 1, reason: 'unreadable' },
  ])
})

// A stand-in for the catalog: the key and what it was given, so the sentence chosen is what is asserted.
const t = ((key: string, values?: Record<string, unknown>) => `${key} ${JSON.stringify(values ?? {})}`) as unknown as
  TFunction<'commsNewsletter'>

test('a campaign going out says how far it has got, and a paused one that it waits', () => {
  const going = campaign({ counts: counts({ recipients: 1812, sent: 400 }), sentAt: '2026-10-13T09:52:00.000Z', status: 'sending' })
  assert.equal(sendingShare(going.counts!), 400 / 1812)
  assert.equal(statusSentence(going, t, 'en-GB'), 'status.sentSoFar {"sent":"400","total":"1,812"}')
  const paused = { ...going, paused: { reason: 'providerLimit' as const, until: '2026-10-13T10:12:00.000Z' } }
  assert.match(statusSentence(paused, t, 'en-GB'), /^status\.pausedUntil /)
  assert.match(statusSentence(campaign({ sentAt: '2026-10-01T07:30:00.000Z', status: 'sent' }), t, 'en-GB'), /^status\.sentOn /)
})

test('the usual send hour is the one most past campaigns went out at', () => {
  const at = (iso: string) => campaign({ sentAt: iso, status: 'sent' })
  const hour = (iso: string) => {
    const date = new Date(iso)
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }
  assert.equal(usualSendHour([campaign()]), null, 'nothing has gone out yet')
  assert.equal(
    usualSendHour([at('2026-09-14T07:30:00.000Z'), at('2026-10-01T07:30:00.000Z'), at('2026-08-05T15:00:00.000Z')]),
    hour('2026-09-14T07:30:00.000Z'),
  )
})

test('a refusal is explained only when it carries one of the newsletter’s own codes', () => {
  assert.equal(newsletterErrorCode(new ApiClientError('no', 'NEWSLETTER_NOT_DRAFT', 409)), 'NEWSLETTER_NOT_DRAFT')
  assert.equal(newsletterErrorCode(new ApiClientError('no', 'FORBIDDEN', 403)), null)
  assert.equal(newsletterErrorCode(new ApiClientError('no', undefined, 500)), null)
  assert.equal(newsletterErrorCode(new Error('offline')), null)
})
