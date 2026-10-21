import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma } from '@prisma/client'
import {
  NEWSLETTER_ACTIVITY_EVENT,
  NewsletterCampaignReportSchema,
  NewsletterRecipientPageSchema,
  type NewsletterRecipientPage,
} from '@nessie/schemas'

import { newsletterWorld, ROOT, sentCampaign, type NewsletterWorld } from './newsletter-fixture.js'

/**
 * What a team reads back about a sent campaign (docs/standards/newsletter.md
 * → "Public addresses") against real Postgres, over events and delivery rows
 * written by hand so every number has one known cause: the totals, the first
 * day, the links, why people left, and the recipients by what they did.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** Eight deliveries with one of every outcome, and the events behind them. */
const reported = async (f: NewsletterWorld) => {
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák'); f.person('r3', '山田 太郎')
  f.person('r4', 'Émile 100%_x'); f.person('r5', 'Olga Kovalenko'); f.person('r6', 'Petr Svoboda')
  f.person('r7', 'Left Quietly'); f.person('r8', 'Still Waiting'); f.person('r9', 'No Address', [])
  const sentAt = new Date(Date.now() - 2 * HOUR)
  const campaign = await sentCampaign(f, ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9'], { sentAt })
  const at = (offset: number) => new Date(sentAt.getTime() + offset)
  const id = (recordId: string) => campaign.recipient(recordId).id
  const set = (recordId: string, data: object) => f.prisma.newsletterRecipient.update({ where: { id: id(recordId) }, data })
  await f.prisma.newsletterEvent.createMany({ data: [
    { kind: 'open', occurredAt: at(10 * MINUTE), recipientId: id('r1') },
    { kind: 'open', occurredAt: at(70 * MINUTE), recipientId: id('r1') },
    { kind: 'click', linkIndex: 0, occurredAt: at(70 * MINUTE), recipientId: id('r1') },
    // The last second of the first day, and an hour after it.
    { kind: 'open', occurredAt: at(24 * HOUR - 1000), recipientId: id('r2') },
    { kind: 'open', occurredAt: at(25 * HOUR), recipientId: id('r2') },
    { kind: 'open', occurredAt: at(2 * HOUR), recipientId: id('r5') },
    { kind: 'click', linkIndex: 1, occurredAt: at(2 * HOUR), recipientId: id('r5') },
    { kind: 'click', linkIndex: 1, occurredAt: at(3 * HOUR), recipientId: id('r5') },
  ].map((event) => ({ ...event, campaignId: campaign.id })) })
  await set('r1', { clickCount: 1, firstClickedAt: at(70 * MINUTE), firstOpenedAt: at(10 * MINUTE),
    lastClickedAt: at(70 * MINUTE), lastOpenedAt: at(70 * MINUTE), openCount: 2 })
  await set('r2', { firstOpenedAt: at(24 * HOUR - 1000), lastOpenedAt: at(25 * HOUR), openCount: 2 })
  await set('r4', { bounce: 'hard', failure: '550 5.1.1 no such user', state: 'bounced' })
  await set('r5', { clickCount: 2, firstClickedAt: at(2 * HOUR), firstOpenedAt: at(2 * HOUR), lastClickedAt: at(3 * HOUR),
    lastOpenedAt: at(2 * HOUR), openCount: 1, unsubscribeReason: 'tooMany', unsubscribeScope: 'list', unsubscribedAt: at(4 * HOUR) })
  await set('r6', { failure: '451 4.7.1 try again later', sentAt: null, state: 'failed' })
  await set('r7', { unsubscribeScope: 'all', unsubscribedAt: at(5 * HOUR) })
  await set('r8', { sentAt: null, state: 'pending' })
  return { ...campaign, at, sentAt }
}

dbTest('the report counts totals, the first day, each link and why people left', async (t) => {
  const f = await newsletterWorld(t)
  const campaign = await reported(f)
  // Somebody who joined the list after it went out, for the resend's "joined since".
  f.person('r10', 'Joined Since'); await f.join(campaign.list.id, ['r10'], f.authority.id, new Date())
  const report = NewsletterCampaignReportSchema.parse((await f.get(`${ROOT}/campaigns/${campaign.id}/report`)).json().data)
  assert.equal(report.opensTotal, 5); assert.equal(report.clicksTotal, 3)

  // Twenty-four hours from when sending began; what came later is in the totals and not on the curve.
  assert.equal(report.firstDay.length, 24)
  assert.deepEqual(report.firstDay.map((bucket) => bucket.hour), Array.from({ length: 24 }, (_, hour) => hour))
  const busy = report.firstDay.filter((bucket) => bucket.opens + bucket.clicks > 0)
  assert.deepEqual(busy, [
    { clicks: 0, hour: 0, opens: 1 }, { clicks: 1, hour: 1, opens: 1 }, { clicks: 1, hour: 2, opens: 1 },
    { clicks: 1, hour: 3, opens: 0 }, { clicks: 0, hour: 23, opens: 1 },
  ])
  assert.equal(report.firstDay.reduce((sum, bucket) => sum + bucket.opens, 0), 4)

  // The link table fixed at send, with who pressed each place in it.
  assert.deepEqual(report.links, [
    { clickedUnique: 1, clicksTotal: 1, label: 'the menu', url: 'https://acme.test/menu' },
    { clickedUnique: 1, clicksTotal: 2, label: 'Order', url: 'https://acme.test/order' },
  ])
  assert.deepEqual(report.unsubscribeReasons,
    { neverSignedUp: 0, notInterested: 0, notRelevant: 0, other: 0, tooMany: 1, unspecified: 1 })
  // Who was on the list and not sent it, as the audience found them.
  assert.deepEqual(report.skipped,
    { bounced: 0, declined: 0, duplicate: 0, noEmail: 1, notConfirmed: 0, unreadable: 0, unsubscribed: 0 })
  // Delivered and never opened, still subscribed: r3 alone. Joined since: r10 alone (r9 was there before).
  assert.deepEqual(report.resendAudience, { newPeople: 1, unopened: 1 })

  // A draft has nothing to report, and says so with zeros rather than an error.
  const draft = await f.create()
  const empty = NewsletterCampaignReportSchema.parse((await f.get(`${ROOT}/campaigns/${draft.id}/report`)).json().data)
  assert.deepEqual([empty.opensTotal, empty.clicksTotal, empty.links, empty.resendAudience],
    [0, 0, [], { newPeople: 0, unopened: 0 }])
  assert.ok(empty.firstDay.every((bucket) => bucket.opens === 0 && bucket.clicks === 0))
})

dbTest('the report names the follow-up conversation once the agent has been woken in it', async (t) => {
  const f = await newsletterWorld(t)
  const campaign = await reported(f)
  const report = async () =>
    NewsletterCampaignReportSchema.parse((await f.get(`${ROOT}/campaigns/${campaign.id}/report`)).json().data)
  const juno = await f.agent('Juno')
  const chosen = await f.send('PUT', `${ROOT}/settings`, { defaultAgentId: juno.id })
  assert.equal(chosen.statusCode, 200, chosen.body)
  // Chosen, not yet told anything: there is no conversation to open.
  assert.equal((await report()).followUpConversation, null)

  const trigger = await f.prisma.agentTrigger.findFirstOrThrow({
    where: { agentId: juno.id, eventName: NEWSLETTER_ACTIVITY_EVENT }, select: { id: true, targetChannelId: true },
  })
  assert.ok(trigger.targetChannelId, 'the trigger wakes the agent in the team’s follow-up room')
  const thread = await f.prisma.thread.create({
    data: { agentId: juno.id, channelId: trigger.targetChannelId, title: campaign.name }, select: { id: true },
  })
  const delivery = (dedupeKey: string, payload: Record<string, unknown>, createdAt: Date) =>
    f.prisma.agentTriggerDelivery.create({
      data: {
        createdAt, dedupeKey, payload: payload as Prisma.InputJsonValue, source: 'internal_event', status: 'delivered',
        subjectKey: campaign.id, triggerId: trigger.id,
      },
    })
  await delivery('woken', { outcome: 'started', threadId: thread.id }, new Date(Date.now() - 60_000))
  // A later wake the limit refused ran nowhere; the conversation is still the one it was woken in.
  await delivery('refused', { outcome: 'skipped', skipReason: 'wake_limit' }, new Date())
  assert.deepEqual((await report()).followUpConversation, { channelId: trigger.targetChannelId, threadId: thread.id })
})

dbTest('recipients are listed by what they did, searched by name or address, a page at a time', async (t) => {
  const f = await newsletterWorld(t)
  const campaign = await reported(f)
  const recipients = `${ROOT}/campaigns/${campaign.id}/recipients`
  const read = async (query = ''): Promise<NewsletterRecipientPage> => {
    const response = await f.get(`${recipients}${query}`)
    assert.equal(response.statusCode, 200, response.body)
    return NewsletterRecipientPageSchema.parse(response.json().data)
  }
  const people = (page: NewsletterRecipientPage) => page.rows.map((row) => row.record.recordId)

  const all = await read()
  assert.deepEqual(people(all), ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'])
  assert.deepEqual(all.meta, { hasMore: false, nextCursor: null, prevCursor: null, total: 8 })
  // The worst news wins; a click implies an open.
  assert.deepEqual(all.rows.map((row) => row.outcome),
    ['clicked', 'opened', 'unopened', 'bounced', 'unsubscribed', 'failed', 'unsubscribed', 'waiting'])
  const [jana, , , emile, olga, petr, quiet] = all.rows
  assert.deepEqual(jana, {
    bounce: null, clicks: 1, email: 'r1@example.test', failure: null, id: campaign.recipient('r1').id,
    lastActivityAt: campaign.at(70 * MINUTE).toISOString(), name: 'Jana Nováková', opens: 2, outcome: 'clicked',
    // The record's address, as the Contacts pages name one.
    record: { provider: 'deepcrm', recordId: 'r1', teamKey: f.seed.teamA },
    unsubscribe: null,
  })
  assert.deepEqual([emile?.bounce, emile?.failure, emile?.name], ['hard', '550 5.1.1 no such user', 'Émile 100%_x'])
  assert.deepEqual([olga?.unsubscribe, olga?.lastActivityAt],
    [{ reason: 'tooMany', scope: 'list' }, campaign.at(4 * HOUR).toISOString()])
  assert.deepEqual([petr?.outcome, petr?.failure, petr?.lastActivityAt], ['failed', '451 4.7.1 try again later', null])
  assert.deepEqual(quiet?.unsubscribe, { reason: null, scope: 'all' })

  // Each filter is a fact, so its rows add up to the campaign's own count of it.
  for (const [filter, expected] of [
    ['all', ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8']],
    ['opened', ['r1', 'r2', 'r5']],
    ['unopened', ['r3', 'r7']],
    ['clicked', ['r1', 'r5']],
    ['bounced', ['r4']],
    ['unsubscribed', ['r5', 'r7']],
  ] as const) {
    const page = await read(`?filter=${filter}`)
    assert.deepEqual(people(page), expected, filter); assert.equal(page.meta.total, expected.length, filter)
  }

  // Name or address, whatever the letter case; what is typed is text, never a pattern.
  for (const [q, expected] of [
    ['NOVá', ['r1']], ['r2@EXAMPLE', ['r2']], ['太郎', ['r3']], ['100%', ['r4']], ['%_', ['r4']], ['%', ['r4']],
    ['_', ['r4']], ['example.test', ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8']], ['nobody', []], ['  olga  ', ['r5']],
  ] as const) {
    assert.deepEqual(people(await read(`?q=${encodeURIComponent(q)}`)), expected, q)
  }
  assert.deepEqual(people(await read('?filter=opened&q=o')), ['r1', 'r2', 'r5'])
  assert.deepEqual(people(await read('?filter=clicked&q=olga')), ['r5'])

  // A page at a time by an opaque cursor, the total beside every page.
  const first = await read('?limit=3')
  assert.deepEqual([people(first), first.meta.hasMore, first.meta.total], [['r1', 'r2', 'r3'], true, 8])
  assert.ok(first.meta.nextCursor && !first.meta.nextCursor.includes('@'))
  const second = await read(`?limit=3&cursor=${first.meta.nextCursor}`)
  assert.deepEqual([people(second), second.meta.hasMore, second.meta.total], [['r4', 'r5', 'r6'], true, 8])
  const third = await read(`?limit=3&cursor=${second.meta.nextCursor}`)
  assert.deepEqual([people(third), third.meta.hasMore, third.meta.nextCursor, third.meta.total], [['r7', 'r8'], false, null, 8])
  const opened = await read('?filter=opened&limit=2')
  assert.deepEqual([people(opened), opened.meta.total], [['r1', 'r2'], 3])
  assert.deepEqual(people(await read(`?filter=opened&limit=2&cursor=${opened.meta.nextCursor}`)), ['r5'])

  for (const query of ['?cursor=not-a-cursor', '?limit=0', '?limit=101', '?filter=waiting', '?sort=name']) {
    const refused = await f.get(`${recipients}${query}`)
    assert.equal(refused.statusCode, 400, query); assert.equal(refused.json().error.code, 'VALIDATION_ERROR')
  }
})
