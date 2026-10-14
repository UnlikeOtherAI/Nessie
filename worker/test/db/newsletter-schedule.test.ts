import assert from 'node:assert/strict'

import { Prisma } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'

import {
  reviveStalledNewsletterCampaigns,
  startDueNewsletterCampaigns,
} from '../../src/control/newsletter/sweep.js'
import {
  assertNoForeignNewsletterWork,
  fakeMailbox,
  withNewsletter,
  type NewsletterFixture,
} from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * The newsletter sweeps against real Postgres. They look at every campaign in
 * the database, so each test first checks that this suite's are the only ones
 * they would act on, and asserts only its own.
 */

/** An install with no identity provider: the team's own membership is the authority. */
const unbound: typeof resolveLiveEntitlementDecision = (prisma, input) =>
  resolveLiveEntitlementDecision(prisma, input, { uoaConfigured: false })

const scheduled = async (fixture: NewsletterFixture, emails: string[], due: 'due' | 'later'): Promise<string> => {
  const id = await fixture.campaign(emails, { sentAt: null, status: 'scheduled' })
  // Against the database's clock, which is the one the sweep reads.
  await fixture.prisma.$executeRaw(due === 'due'
    ? Prisma.sql`UPDATE newsletter_campaigns SET scheduled_for = now() - interval '1 minute' WHERE id = ${id}::uuid`
    : Prisma.sql`UPDATE newsletter_campaigns SET scheduled_for = now() + interval '1 hour' WHERE id = ${id}::uuid`)
  return id
}

const campaignOf = (fixture: NewsletterFixture, id: string) =>
  fixture.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } })

runDatabaseTest('a scheduled campaign whose time has come is started once, however many workers look', async () => {
  await withNewsletter(async (fixture) => {
    await assertNoForeignNewsletterWork(fixture.prisma, fixture.organizationId)
    const due = await scheduled(fixture, ['ada@example.com', 'zed@example.com'], 'due')
    const later = await scheduled(fixture, ['ada@example.com'], 'later')
    const deps = { prisma: fixture.prisma, resolveEntitlements: unbound }

    await Promise.all([1, 2, 3].map(() => startDueNewsletterCampaigns(deps)))

    const started = await campaignOf(fixture, due)
    assert.equal(started.status, 'sending')
    assert.ok(started.sentAt, 'the report counts its first day from the moment sending began')
    const jobs = await fixture.queued(due)
    assert.equal(jobs.length, 1, 'three workers looking together queue its first job once')
    assert.ok((jobs[0]?.dueInMs ?? 1) <= 0, 'and it is due now')
    assert.deepEqual([(await campaignOf(fixture, later)).status, (await fixture.queued(later)).length],
      ['scheduled', 0], 'a campaign whose time has not come is left alone')

    // It goes to the people who were on the list when it was scheduled.
    const mailbox = fakeMailbox()
    await fixture.send(due, mailbox)
    assert.equal((await campaignOf(fixture, due)).status, 'sent')
    assert.deepEqual(mailbox.handedOverTo(), ['ada@example.com', 'zed@example.com'])
  })
})

runDatabaseTest('a campaign whose scheduler left the team goes back to a draft, its audience with it', async () => {
  await withNewsletter(async (fixture) => {
    await assertNoForeignNewsletterWork(fixture.prisma, fixture.organizationId)
    const leftTeam = await scheduled(fixture, ['ada@example.com', 'zed@example.com'], 'due')
    const nobody = await scheduled(fixture, ['ada@example.com'], 'due')
    await fixture.prisma.newsletterCampaign.update({ where: { id: nobody }, data: { sentByUserId: null } })
    // Still in the organisation, no longer in the team whose customers the list holds.
    await fixture.prisma.teamMember.deleteMany({ where: { teamId: fixture.teamId, userId: fixture.memberId } })

    await startDueNewsletterCampaigns({ prisma: fixture.prisma, resolveEntitlements: unbound })

    for (const id of [leftTeam, nobody]) {
      const campaign = await campaignOf(fixture, id)
      assert.deepEqual(
        [campaign.status, campaign.scheduledFor, campaign.audienceState, campaign.sendContext,
          campaign.audienceProgress, campaign.recipientCount, campaign.sentAt, campaign.sentByUserId],
        ['draft', null, 'none', null, null, 0, null, null],
      )
      assert.equal(await fixture.prisma.newsletterRecipient.count({ where: { campaignId: id } }), 0)
      assert.equal((await fixture.queued(id)).length, 0, 'nothing is queued for a draft')
    }
  })
})

runDatabaseTest('no answer about the scheduler is not a "no": the campaign waits and starts on a later pass', async () => {
  await withNewsletter(async (fixture) => {
    await assertNoForeignNewsletterWork(fixture.prisma, fixture.organizationId)
    const id = await scheduled(fixture, ['ada@example.com'], 'due')

    await startDueNewsletterCampaigns({
      prisma: fixture.prisma, resolveEntitlements: async () => ({ status: 'unavailable' }),
    })
    assert.equal((await campaignOf(fixture, id)).status, 'scheduled')
    assert.equal(await fixture.prisma.newsletterRecipient.count({ where: { campaignId: id } }), 1)
    assert.equal((await fixture.queued(id)).length, 0)

    await startDueNewsletterCampaigns({ prisma: fixture.prisma, resolveEntitlements: unbound })
    assert.equal((await campaignOf(fixture, id)).status, 'sending')
    assert.equal((await fixture.queued(id)).length, 1)
  })
})

runDatabaseTest('a sending campaign that lost its job gets one back, once a horizon', async () => {
  await withNewsletter(async (fixture) => {
    await assertNoForeignNewsletterWork(fixture.prisma, fixture.organizationId)
    const idleFor = (id: string, minutes: number) => fixture.prisma.$executeRaw(Prisma.sql`
      UPDATE newsletter_campaigns SET updated_at = now() - (${minutes} * interval '1 minute') WHERE id = ${id}::uuid
    `)
    const pausedUntil = (id: string, minutes: number) => fixture.prisma.$executeRaw(Prisma.sql`
      UPDATE newsletter_campaigns
      SET paused_until = now() + (${minutes} * interval '1 minute'), pause_reason = 'providerLimit'
      WHERE id = ${id}::uuid
    `)
    const emails = ['ada@example.com']
    const stalled = await fixture.campaign(emails)
    const moving = await fixture.campaign(emails)
    const paused = await fixture.campaign(emails)
    const justResumed = await fixture.campaign(emails)
    const finished = await fixture.campaign(emails, { status: 'sent' })
    for (const id of [stalled, paused, justResumed, finished]) await idleFor(id, 11)
    await idleFor(moving, 2)
    await pausedUntil(paused, 30)
    // Its pause ended a minute ago: the job that ends it is its own, and is on its way.
    await pausedUntil(justResumed, -1)

    await Promise.all([1, 2, 3].map(() => reviveStalledNewsletterCampaigns(fixture.prisma)))

    assert.equal((await fixture.queued(stalled)).length, 1, 'three workers looking together revive it once')
    for (const id of [moving, paused, justResumed, finished]) {
      assert.equal((await fixture.queued(id)).length, 0)
    }

    // The revived job does the work, and a pass a minute later finds nothing stalled.
    const mailbox = fakeMailbox()
    await fixture.send(stalled, mailbox)
    assert.equal((await campaignOf(fixture, stalled)).status, 'sent')
    await reviveStalledNewsletterCampaigns(fixture.prisma)
    assert.equal((await fixture.queued(stalled)).length, 1)
  })
})
