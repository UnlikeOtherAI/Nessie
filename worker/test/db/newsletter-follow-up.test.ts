import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  INTERNAL_EVENT_PAYLOAD_MAX_BYTES,
  NEWSLETTER_ACTIVITY_BOUNDS,
  NEWSLETTER_FOLLOW_UP_PURPOSE,
  NEWSLETTER_FOLLOW_UP_TOPIC,
  internalEventPayloadBytes,
} from '@nessie/schemas'

import {
  NEWSLETTER_FOLLOW_UP_LIMITED_RETRY_MS,
  NEWSLETTER_FOLLOW_UP_SETTLE_MS,
  tellNewsletterFollowUp,
  type NewsletterFollowUpOutcome,
} from '../../src/control/newsletter/follow-up.js'
import { runJobOf } from './internal-event-fixture.js'
import {
  cursorOf,
  followUpDeliveries,
  job,
  LINKS,
  minutesAfterSend,
  payloadsTold,
  seedNewsletter,
} from './newsletter-follow-up-fixture.js'
import { assertGlobalQueuesQuiet } from './support.js'

// The `newsletter.follow-up` job (docs/standards/newsletter.md → "Follow-up"):
// what recipients did since the agent was last told, as one wake; the cursor
// that makes a second job say nothing; who the effective agent is; and what
// happens when there is nobody to tell or the wake limit refuses.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const told = (outcome: NewsletterFollowUpOutcome) =>
  outcome.kind === 'told' ? outcome : assert.fail(`the agent was not told: ${JSON.stringify(outcome)}`)

const threadOf = (outcome: NewsletterFollowUpOutcome): string => {
  const threadId = told(outcome).fired.deliveries[0]?.threadId
  return threadId ?? assert.fail('the wake has no thread')
}

const names = (people: ReadonlyArray<{ name: string }>) => people.map((person) => person.name).sort()

runDatabaseTest('the wake names who clicked which link, who opened and who left, as the agent, in the campaign\'s thread', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const agentId = await s.agent('Scout')
  const listId = await s.list('Regulars')
  const campaignId = await s.campaign({ listId, agentId })
  const jana = await s.recipient(campaignId, 'Jana Nováková', { openedAt: 3, clicked: { at: 5, links: [0, 1] } })
  await s.recipient(campaignId, 'Tomás Ó Briain', { openedAt: 4 })
  await s.recipient(campaignId, 'Li Wei', { openedAt: 6, unsubscribed: { at: 7, scope: 'all', reason: 'tooMany' } })
  await s.recipient(campaignId, 'Ada Obi', { openedAt: 8, clicked: { at: 9, links: [1] }, unsubscribed: { at: 12, scope: 'list', reason: null } })
  await s.recipient(campaignId, 'Nobody Yet')
  assert.deepEqual(await s.choose(agentId).then((chosen) => chosen.change), 'created')

  const outcome = await tellNewsletterFollowUp(prisma, job(campaignId))
  const threadId = threadOf(outcome)
  assert.equal(told(outcome).agentId, agentId)
  assert.equal(told(outcome).fired.deliveries[0]?.outcome, 'started')
  // The cursor is the newest thing anybody did: Ada left twelve minutes in.
  assert.deepEqual(await cursorOf(prisma, campaignId), minutesAfterSend(12))

  const [payload] = await payloadsTold(prisma, threadId)
  assert.ok(payload)
  assert.deepEqual(payload.campaign, {
    id: campaignId, name: 'October news', subject: 'New beans, and a table for two', list: 'Regulars',
  })
  assert.deepEqual([payload.since, payload.until], [null, minutesAfterSend(12).toISOString()])
  assert.deepEqual(payload.counts, { clicked: 2, opened: 1, unsubscribed: 2 })
  assert.deepEqual(payload.more, { clicked: 0, opened: 0, unsubscribed: 0 })
  assert.deepEqual(payload.links, [
    { link: 1, ...LINKS[1], clicks: 2 },
    { link: 0, ...LINKS[0], clicks: 1 },
  ])
  assert.deepEqual(payload.clicked.map((person) => [person.name, person.links]), [
    ['Ada Obi', [1]],
    ['Jana Nováková', [0, 1]],
  ])
  assert.deepEqual(payload.clicked[1], {
    recipientId: jana.id,
    name: 'Jana Nováková',
    email: jana.email,
    record: { provider: 'deepcrm', recordId: jana.providerRecordId },
    links: [0, 1],
  })
  // Somebody who clicked or left is told once, there, and not again as an opener.
  assert.deepEqual(names(payload.opened), ['Tomás Ó Briain'])
  assert.deepEqual(payload.unsubscribed.map((person) => [person.name, person.scope, person.reason]), [
    ['Ada Obi', 'list', null],
    ['Li Wei', 'all', 'tooMany'],
  ])

  // The thread is the campaign's own, in the team's follow-up room, opened by nobody.
  const thread = await prisma.thread.findUniqueOrThrow({
    where: { id: threadId },
    select: {
      agentId: true, startedByUserId: true, title: true, channel: { select: { label: true, visibility: true } },
    },
  })
  assert.deepEqual(thread, {
    agentId, startedByUserId: null, title: 'October news',
    channel: { label: 'newsletter-follow-up', visibility: 'public' },
  })
  // It runs as the agent, with no person behind it.
  const run = await prisma.run.findFirstOrThrow({ where: { threadId }, select: { id: true } })
  const queued = await runJobOf(prisma, run.id)
  assert.deepEqual([queued.actorContext.actor.actorType, queued.actorContext.actor.actorId], ['agent', agentId])
  assert.equal(queued.actorContext.actionContext['purpose'], NEWSLETTER_FOLLOW_UP_PURPOSE)
  assert.equal(queued.actorContext.actionContext['effectiveUserId'] ?? null, null)
  // What the trigger's history keeps is counts: nobody's name or address.
  const { deliveries } = await followUpDeliveries(prisma, agentId)
  assert.deepEqual(deliveries.map((delivery) => delivery.envelope.summary), [{
    campaignId, since: null, until: minutesAfterSend(12).toISOString(), clicked: 2, opened: 1, unsubscribed: 2,
  }])
  assert.doesNotMatch(JSON.stringify(deliveries.map((delivery) => delivery.payload)), /Jana|example\.test/)
})

runDatabaseTest('nothing new wakes nobody and moves nothing; what comes after is told from the cursor on', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const agentId = await s.agent('Scout')
  const campaignId = await s.campaign({ agentId })
  await s.recipient(campaignId, 'Early Opener', { openedAt: 2 })
  await s.choose(agentId)

  const first = await tellNewsletterFollowUp(prisma, job(campaignId))
  const threadId = threadOf(first)
  assert.deepEqual(await cursorOf(prisma, campaignId), minutesAfterSend(2))

  // A second job for the same window: one delivery, the cursor where it was.
  assert.deepEqual(await tellNewsletterFollowUp(prisma, job(campaignId)), { kind: 'nothing', reason: 'no_activity' })
  assert.equal((await followUpDeliveries(prisma, agentId)).deliveries.length, 1)
  assert.deepEqual(await cursorOf(prisma, campaignId), minutesAfterSend(2))

  // Later activity is its own wake, from the cursor: the early opener is not told again.
  await s.recipient(campaignId, 'Late Clicker', { openedAt: 30, clicked: { at: 31, links: [2] } })
  const second = await tellNewsletterFollowUp(prisma, job(campaignId))
  assert.equal(threadOf(second), threadId, 'every wake of a campaign lands in its one thread')
  // The first run still holds the thread, so this one waits behind it.
  assert.equal(told(second).fired.deliveries[0]?.outcome, 'pended')
  assert.deepEqual(await cursorOf(prisma, campaignId), minutesAfterSend(31))
  const [, later] = await payloadsTold(prisma, threadId)
  assert.ok(later)
  assert.equal(later.since, minutesAfterSend(2).toISOString())
  assert.deepEqual([names(later.clicked), names(later.opened)], [['Late Clicker'], []])
  assert.deepEqual(later.counts, { clicked: 1, opened: 0, unsubscribed: 0 })

  // A third batch folds into the kickoff still waiting: no run of its own, and the agent is told all the same.
  await s.recipient(campaignId, 'Night Owl', { openedAt: 55 })
  const third = await tellNewsletterFollowUp(prisma, job(campaignId))
  assert.equal(told(third).fired.deliveries[0]?.outcome, 'folded')
  assert.deepEqual(await cursorOf(prisma, campaignId), minutesAfterSend(55))
  assert.deepEqual((await payloadsTold(prisma, threadId)).map((payload) => names(payload.opened)), [
    ['Early Opener'], [], ['Night Owl'],
  ])
  assert.equal(await prisma.run.count({ where: { threadId } }), 1)
})

runDatabaseTest('activity too new to have settled is left for a look of its own, which tells it', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const agentId = await s.agent('Scout')
  const campaignId = await s.campaign({ agentId })
  await s.recipient(campaignId, 'Settled Opener', { openedAt: 2 })
  await s.recipient(campaignId, 'Fresh Clicker', { openedAt: 20, clicked: { at: 20, links: [0] } })
  await s.choose(agentId)
  const looks = () => prisma.queueJob.findMany({
    where: { topic: NEWSLETTER_FOLLOW_UP_TOPIC, payload: { path: ['campaignId'], equals: campaignId } },
    select: { idempotencyKey: true },
  })

  // Ten seconds after the click it may still be committing: only the settled open is told.
  const soon = new Date(minutesAfterSend(20).getTime() + 10_000)
  const threadId = threadOf(await tellNewsletterFollowUp(prisma, job(campaignId), soon))
  assert.deepEqual(await cursorOf(prisma, campaignId), minutesAfterSend(2))
  const enqueued = await looks()
  assert.equal(enqueued.length, 1)
  assert.match(enqueued[0]?.idempotencyKey ?? '', new RegExp(`^newsletter-follow-up:settled:${campaignId}:\\d+$`))
  // The same job handed out again asks for the same look, not another.
  const again = await tellNewsletterFollowUp(prisma, job(campaignId), soon)
  assert.deepEqual(again, { kind: 'nothing', reason: 'no_activity' })
  assert.equal((await looks()).length, 1)

  // That look tells the click, from the cursor on, and asks for nothing more.
  const settled = new Date(soon.getTime() + NEWSLETTER_FOLLOW_UP_SETTLE_MS * 2)
  assert.equal(threadOf(await tellNewsletterFollowUp(prisma, job(campaignId), settled)), threadId)
  assert.deepEqual(await cursorOf(prisma, campaignId), minutesAfterSend(20))
  const [first, second] = await payloadsTold(prisma, threadId)
  assert.deepEqual([names(first?.opened ?? []), names(first?.clicked ?? [])], [['Settled Opener'], []])
  assert.deepEqual(
    [second?.since, names(second?.clicked ?? [])],
    [minutesAfterSend(2).toISOString(), ['Fresh Clicker']],
  )
  assert.equal((await looks()).length, 1)
})

runDatabaseTest('two jobs at once for one campaign tell it once', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const agentId = await s.agent('Scout')
  const campaignId = await s.campaign({ agentId })
  await s.recipient(campaignId, 'One Opener', { openedAt: 1 })
  await s.choose(agentId)

  const outcomes = await Promise.all([
    tellNewsletterFollowUp(prisma, job(campaignId)),
    tellNewsletterFollowUp(prisma, job(campaignId)),
  ])
  assert.deepEqual(outcomes.map((outcome) => outcome.kind).sort(), ['nothing', 'told'])
  assert.equal((await followUpDeliveries(prisma, agentId)).deliveries.length, 1)
  assert.equal(await prisma.run.count({ where: { agentId } }), 1)
})

runDatabaseTest('the campaign\'s own agent wins, then its list\'s, then the team\'s default', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const [byDefault, byList, byCampaign] = await Promise.all([s.agent('Default'), s.agent('List'), s.agent('Campaign')])
  for (const agentId of [byDefault, byList, byCampaign]) await s.choose(agentId!)
  const [plainList, listWithAgent] = await Promise.all([s.list('Everyone'), s.list('Regulars')])
  await prisma.newsletterSettings.create({
    data: { teamId: s.teamId, organizationId: s.organizationId, defaultAgentId: byDefault! },
  })
  await prisma.newsletterListAgent.create({
    data: { listId: listWithAgent!, organizationId: s.organizationId, teamId: s.teamId, agentId: byList! },
  })
  const expectations: Array<[string, string]> = [
    [await s.campaign({ listId: plainList }), byDefault!],
    [await s.campaign({ listId: listWithAgent }), byList!],
    [await s.campaign({ listId: listWithAgent, agentId: byCampaign }), byCampaign!],
  ]
  for (const [campaignId, agentId] of expectations) {
    await s.recipient(campaignId, 'An Opener', { openedAt: 1 })
    assert.equal(told(await tellNewsletterFollowUp(prisma, job(campaignId))).agentId, agentId)
  }
  // Each agent was woken for its own campaign and no other.
  for (const [campaignId, agentId] of expectations) {
    const { deliveries } = await followUpDeliveries(prisma, agentId)
    assert.deepEqual(deliveries.map((delivery) => delivery.envelope.subjectKey), [campaignId])
  }
})

runDatabaseTest('with nobody to tell, nothing is written and the cursor waits', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const written = () => Promise.all([
    prisma.agentTriggerDelivery.count({ where: { trigger: { agent: { organizationId: s.organizationId } } } }),
    prisma.run.count({ where: { agent: { organizationId: s.organizationId } } }),
    prisma.message.count({ where: { thread: { channel: { organizationId: s.organizationId } } } }),
  ])

  // No agent anywhere: not the campaign's, not a list's, not the team's.
  const unfollowed = await s.campaign()
  await s.recipient(unfollowed, 'An Opener', { openedAt: 1 })
  assert.deepEqual(await tellNewsletterFollowUp(prisma, job(unfollowed)), { kind: 'nothing', reason: 'no_agent' })

  // An agent of another team is nobody here: the team is the boundary.
  const elsewhere = await s.agent('Elsewhere', await s.team('Another team'))
  const crossed = await s.campaign({ agentId: elsewhere })
  await s.recipient(crossed, 'An Opener', { openedAt: 1 })
  assert.deepEqual(await tellNewsletterFollowUp(prisma, job(crossed)), { kind: 'nothing', reason: 'no_agent' })

  // A campaign that is gone.
  assert.deepEqual(
    await tellNewsletterFollowUp(prisma, job('3f1c2a4d-5e6f-4a70-8b81-92a3b4c5d6e7')),
    { kind: 'nothing', reason: 'no_campaign' },
  )

  // An agent whose trigger somebody paused is not woken, and what it missed waits for it.
  const agentId = await s.agent('Scout')
  const campaignId = await s.campaign({ agentId })
  await s.recipient(campaignId, 'First Clicker', { openedAt: 1, clicked: { at: 2, links: [0] } })
  const { triggerId } = await s.choose(agentId)
  await prisma.agentTrigger.update({ where: { id: triggerId }, data: { enabled: false, status: 'paused' } })
  assert.deepEqual(await tellNewsletterFollowUp(prisma, job(campaignId)), { kind: 'not_told', reason: 'no_trigger' })
  assert.deepEqual(await written(), [0, 0, 0])
  for (const id of [unfollowed, crossed, campaignId]) assert.equal(await cursorOf(prisma, id), null)

  // Choosing the agent again switches its trigger back on, and the next wake covers everything.
  assert.deepEqual(await s.choose(agentId), { triggerId, change: 'resumed' })
  await s.recipient(campaignId, 'Second Clicker', { openedAt: 40, clicked: { at: 41, links: [1] } })
  const [payload] = await payloadsTold(prisma, threadOf(await tellNewsletterFollowUp(prisma, job(campaignId))))
  assert.ok(payload)
  assert.deepEqual([payload.since, names(payload.clicked)], [null, ['First Clicker', 'Second Clicker']])
})

runDatabaseTest('a wake the limit refuses leaves the cursor, is tried again by itself, and then covers everything', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const agentId = await s.agent('Scout')
  const campaignId = await s.campaign({ agentId })
  await s.recipient(campaignId, 'First Clicker', { openedAt: 1, clicked: { at: 2, links: [0] } })
  const { triggerId } = await s.choose(agentId)
  // Six wakes of this campaign in the last hour: the event's hourly limit.
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "agent_trigger_deliveries" ("id", "trigger_id", "dedupe_key", "status", "source", "payload", "subject_key")
    SELECT gen_random_uuid(), ${triggerId}::uuid, 'earlier:' || n, 'delivered', 'internal_event',
           jsonb_build_object('outcome', 'started'), ${campaignId}
    FROM generate_series(1, 6) AS n`)
  const retries = () => prisma.queueJob.findMany({
    where: { topic: NEWSLETTER_FOLLOW_UP_TOPIC, payload: { path: ['campaignId'], equals: campaignId } },
    select: { enqueuedAt: true, idempotencyKey: true },
  })

  const now = new Date()
  const limited = job(campaignId)
  assert.deepEqual(await tellNewsletterFollowUp(prisma, limited, now), { kind: 'not_told', reason: 'wake_limit' })
  assert.equal(await cursorOf(prisma, campaignId), null)
  assert.equal(await prisma.run.count({ where: { agentId } }), 0)
  const [retry, ...others] = await retries()
  assert.ok(retry)
  assert.equal(others.length, 0)
  assert.match(retry.idempotencyKey ?? '', new RegExp(`^newsletter-follow-up:limited:${campaignId}:\\d+$`))
  const wait = retry.enqueuedAt.getTime() - now.getTime()
  assert.ok(Math.abs(wait - NEWSLETTER_FOLLOW_UP_LIMITED_RETRY_MS) < 5 * 60_000, `tried again in about an hour, not ${wait} ms`)

  // The queue hands the same job out again: the same refusal, not another row and not another retry.
  assert.deepEqual(await tellNewsletterFollowUp(prisma, limited, now), { kind: 'not_told', reason: 'duplicate' })
  assert.equal((await retries()).length, 1)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId, status: 'skipped' } }), 1)

  // An hour on the limit has moved: the retry tells what was refused and what came since.
  await prisma.agentTriggerDelivery.updateMany({
    where: { triggerId, dedupeKey: { startsWith: 'earlier:' } },
    data: { createdAt: new Date(now.getTime() - 2 * 60 * 60_000) },
  })
  await s.recipient(campaignId, 'Second Clicker', { openedAt: 50, clicked: { at: 51, links: [1] } })
  const later = new Date(now.getTime() + NEWSLETTER_FOLLOW_UP_LIMITED_RETRY_MS)
  const [payload] = await payloadsTold(prisma, threadOf(await tellNewsletterFollowUp(prisma, job(campaignId), later)))
  assert.ok(payload)
  assert.deepEqual([payload.since, names(payload.clicked)], [null, ['First Clicker', 'Second Clicker']])
  assert.deepEqual(await cursorOf(prisma, campaignId), minutesAfterSend(51))
})

runDatabaseTest('a campaign with thousands of opens is one wake under the inline limit, with the rest counted', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const agentId = await s.agent('Scout')
  const campaignId = await s.campaign({ agentId, name: 'Vánoční nabídka — všechno, co letos pražíme, na jednom místě' })
  // Long names in a script that costs more bytes than characters.
  const longName = (index: number) => `${'Žofie Šťastná-Dvořáková '.repeat(4)}${index}`
  const row = (index: number) => {
    const clickedAt = index % 10 === 0 ? minutesAfterSend(20 + (index % 30)) : null
    const leftAt = index % 25 === 0 ? minutesAfterSend(40 + (index % 15)) : null
    return {
      campaignId,
      organizationId: s.organizationId,
      teamId: s.teamId,
      authorityId: s.authorityId,
      providerRecordId: `rec-${index}-${'x'.repeat(40)}`,
      email: `zofie.stastna.dvorakova.${index}@velmi-dlouha-domena-prazirny.example.test`,
      name: longName(index),
      state: 'sent',
      lastOpenedAt: minutesAfterSend(1 + (index % 50)),
      lastClickedAt: clickedAt,
      unsubscribedAt: leftAt,
      unsubscribeScope: leftAt ? 'list' : null,
      unsubscribeReason: leftAt ? 'notRelevant' : null,
    }
  }
  await prisma.newsletterRecipient.createMany({ data: Array.from({ length: 3_000 }, (_, index) => row(index)) })
  const clickers = await prisma.newsletterRecipient.findMany({
    where: { campaignId, lastClickedAt: { not: null } }, select: { id: true, lastClickedAt: true },
  })
  await prisma.newsletterEvent.createMany({
    data: clickers.flatMap((clicker, index) => [0, 1, 2].slice(0, 1 + (index % 3)).map((linkIndex) => ({
      campaignId, recipientId: clicker.id, kind: 'click', linkIndex, occurredAt: clicker.lastClickedAt!,
    }))),
  })
  await s.choose(agentId)

  const [payload] = await payloadsTold(prisma, threadOf(await tellNewsletterFollowUp(prisma, job(campaignId))))
  assert.ok(payload)
  const bytes = internalEventPayloadBytes(payload)
  assert.ok(bytes <= INTERNAL_EVENT_PAYLOAD_MAX_BYTES, `${bytes} bytes`)
  // Everybody is counted, whoever is named: 300 clicked, 120 left, and the rest only opened.
  assert.deepEqual(payload.counts, { clicked: 300, opened: 2_640, unsubscribed: 120 })
  assert.ok(payload.clicked.length > 0 && payload.clicked.length <= NEWSLETTER_ACTIVITY_BOUNDS.clicked)
  assert.deepEqual(payload.more, {
    clicked: 300 - payload.clicked.length,
    opened: 2_640 - payload.opened.length,
    unsubscribed: 120 - payload.unsubscribed.length,
  })
  assert.deepEqual(payload.links.map((link) => link.link), [0, 1, 2])
  assert.deepEqual(await cursorOf(prisma, campaignId), minutesAfterSend(50))
})
