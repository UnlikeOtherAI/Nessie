import assert from 'node:assert/strict'
import test from 'node:test'

import { emptyDocument } from '../src/components/features/comms/newsletter/email-blocks'
import { CAMPAIGNS, LISTS, recipientsFor } from '../src/components/features/comms/newsletter/newsletter-mock-data'
import {
  averageRates,
  compareToAverage,
  effectiveAgent,
  isReadyToSend,
  matchesFilter,
  missingSteps,
  recipientCounts,
  resendAudience,
  resendCount,
  sortCampaigns,
  type Campaign,
} from '../src/components/features/comms/newsletter/newsletter-model'

// docs/plans/2026-10-13-newsletter-campaigns-ui.md → "The data".

const draft: Campaign = {
  agentId: null, content: emptyDocument(), createdAt: '2026-10-01T00:00:00.000Z', fromEmail: '', fromName: '', id: 'd',
  listId: null, name: 'Draft', previewText: '', resend: null, scheduledFor: null, sentAt: null, stats: null, status: 'draft',
  subject: '', updatedAt: '2026-10-01T00:00:00.000Z',
}

test('a campaign inherits its agent from the list, then the default, unless it names one', () => {
  const settings = { byList: { l2: 'mia' }, defaultAgentId: 'scout' }
  assert.deepEqual(effectiveAgent({ agentId: null, listId: 'l1' }, settings), { agentId: 'scout', source: 'default' })
  assert.deepEqual(effectiveAgent({ agentId: null, listId: 'l2' }, settings), { agentId: 'mia', source: 'list' })
  assert.deepEqual(effectiveAgent({ agentId: 'me', listId: 'l2' }, settings), { agentId: 'me', source: 'campaign' })
  assert.equal(effectiveAgent({ agentId: null, listId: 'l1' }, { byList: {}, defaultAgentId: null }), null)
})

test('a draft names what it still needs, in the order the page lists it', () => {
  assert.deepEqual(missingSteps(draft), ['recipients', 'sender', 'subject', 'content'])
  const ready: Campaign = {
    ...draft, content: { ...emptyDocument(), blocks: [{ id: 'h', type: 'divider' }] }, fromEmail: 'a@b.c', fromName: 'A',
    listId: 'l1', subject: 'Hello',
  }
  assert.deepEqual(missingSteps(ready), [])
  assert.equal(isReadyToSend(ready), true)
  assert.equal(isReadyToSend({ ...ready, fromName: ' ' }), false, 'a blank sender name is no sender')
})

test('the home strip: Sent holds a campaign still sending; newest first by its moment', () => {
  assert.equal(matchesFilter({ ...draft, status: 'sending' }, 'sent'), true)
  assert.equal(matchesFilter({ ...draft, status: 'scheduled' }, 'sent'), false)
  assert.equal(matchesFilter(draft, 'all'), true)
  const sorted = sortCampaigns(CAMPAIGNS)
  assert.equal(sorted[0]?.id, 'c-sched-1', 'a scheduled campaign sorts by when it goes')
  assert.equal(sorted.at(-1)?.id, 'c-02')
})

test('a resend reaches the people who joined since, the people who did not open, or both', () => {
  const october = CAMPAIGNS.find((campaign) => campaign.id === 'c-10')!
  const list = LISTS.find((row) => row.id === 'l1')!
  const audience = resendAudience(october, list)
  assert.equal(audience.newPeople, list.count - october.stats!.recipients)
  assert.equal(audience.unopened, october.stats!.delivered - october.stats!.openedUnique)
  assert.equal(resendCount(audience, { newPeople: true, unopened: false }), audience.newPeople)
  assert.equal(resendCount(audience, { newPeople: true, unopened: true }), audience.newPeople + audience.unopened)
  assert.deepEqual(resendAudience(draft, null), { newPeople: 0, unopened: 0 }, 'nothing to resend before a send')
})

test('a campaign is above or below the team average only by a clear margin', () => {
  assert.equal(compareToAverage(0.5, 0.4), 'above')
  assert.equal(compareToAverage(0.3, 0.4), 'below')
  assert.equal(compareToAverage(0.42, 0.4), 'typical')
  assert.equal(compareToAverage(0.5, 0), 'typical', 'no average yet means no verdict')
  const average = averageRates(CAMPAIGNS)
  assert.ok(average.open > 0.3 && average.open < 0.6)
})

test('recipient rows count their outcomes, with Opened including Clicked', () => {
  const october = CAMPAIGNS.find((campaign) => campaign.id === 'c-10')!
  const rows = recipientsFor(october, 80)
  const counts = recipientCounts(rows)
  assert.equal(counts.all, 80)
  assert.equal(counts.opened, rows.filter((row) => row.outcome === 'opened' || row.outcome === 'clicked').length)
  assert.equal(counts.opened + counts.unopened + counts.bounced + counts.unsubscribed, 80)
  assert.deepEqual(recipientsFor(october, 80), rows, 'the same campaign draws the same people')
})
