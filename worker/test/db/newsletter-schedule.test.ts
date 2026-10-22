import assert from 'node:assert/strict'

import { Prisma } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { NEWSLETTER_SEND_TOPIC } from '@nessie/schemas'
import { enqueueNewsletterSend } from '@nessie/team-admin'

import { pauseCampaign } from '../../src/control/newsletter/campaign.js'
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

runDatabaseTest('a campaign whose scheduler left the team preserves its audience for explicit permission review', async () => {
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
      assert.equal(campaign.status, 'sending')
      assert.equal(campaign.authorizationPause, 'required')
      assert.equal(campaign.audienceState, 'ready')
      assert.ok(campaign.sendContext)
      assert.equal(await fixture.prisma.newsletterRecipient.count({ where: { campaignId: id } }),
        id === leftTeam ? 2 : 1)
      assert.equal((await fixture.queued(id)).length, 0, 'permission requires an explicit current-person review')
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

runDatabaseTest('a sending campaign with no live job gets one back, however busy it looks', async () => {
  await withNewsletter(async (fixture) => {
    await assertNoForeignNewsletterWork(fixture.prisma, fixture.organizationId)
    const { prisma } = fixture
    const killJobs = (id: string) => prisma.$executeRaw(Prisma.sql`
      UPDATE queue_jobs SET status = 'dead' WHERE topic = ${NEWSLETTER_SEND_TOPIC} AND payload->>'campaignId' = ${id}
    `)
    const pending = async (id: string) =>
      (await fixture.queued(id)).filter((job) => job.status === 'pending').length
    const epochId = async (id: string) => (await campaignOf(fixture, id)).currentSendAuthorityId!
    const emails = ['ada@example.com']
    const lost = await fixture.campaign(emails)
    const exhausted = await fixture.campaign(emails)
    const moving = await fixture.campaign(emails)
    const paused = await fixture.campaign(emails)
    const finished = await fixture.campaign(emails, { status: 'sent' })
    // Its last job failed every attempt and was set aside.
    await enqueueNewsletterSend(prisma, { campaignId: exhausted, authorityEpochId: await epochId(exhausted) })
    await killJobs(exhausted)
    // Its next batch is a minute away, and a pause has the job that ends it.
    await enqueueNewsletterSend(prisma, { campaignId: moving,
      authorityEpochId: await epochId(moving), delayMs: 60_000 })
    await pauseCampaign(prisma, paused, { ms: 30 * 60_000, reason: 'providerLimit', wait: 'fixed' },
      await epochId(paused))
    // People are opening the ones that lost their jobs: the campaigns are written to all the while.
    await prisma.$executeRaw(Prisma.sql`
      UPDATE newsletter_campaigns SET updated_at = now() WHERE id IN (${lost}::uuid, ${exhausted}::uuid)
    `)

    await Promise.all([1, 2, 3].map(() => reviveStalledNewsletterCampaigns(prisma)))

    assert.equal(await pending(lost), 1, 'three workers looking together revive it once')
    assert.equal(await pending(exhausted), 1)
    assert.deepEqual([await pending(moving), await pending(paused), await pending(finished)], [1, 1, 0],
      'a campaign with a live job, or none to do, is left alone')

    // A revived job that fails as well is not replaced on every pass: once a horizon.
    await killJobs(lost)
    await reviveStalledNewsletterCampaigns(prisma)
    assert.equal(await pending(lost), 0)

    // The revived job does the work.
    await fixture.send(exhausted, fakeMailbox())
    assert.equal((await campaignOf(fixture, exhausted)).status, 'sent')
  })
})
