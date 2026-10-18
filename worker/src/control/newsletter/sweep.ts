import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob, queueJobLiveSql } from '@nessie/db'
import { resolveLiveEntitlementDecision, type HumanAuthorityAdmission,
  type PreparedSavedActorAuthority } from '@nessie/runtime'
import { NEWSLETTER_SEND_TOPIC } from '@nessie/schemas'
import { enqueueNewsletterSend, isLiveCommsTeamMember, returnScheduledNewsletterToDraft } from '@nessie/team-admin'

import { NEWSLETTER_STALLED_AFTER_MS } from './pacing.js'
import { reviveStrandedPublicIntake } from './intake-recovery.js'
import { sweepContactForms } from '../contact/sweep.js'
import { sweepNewsletterSignups } from './signup-sweep.js'
import { prepareNewsletterCampaignAuthority, type NewsletterCampaignSource } from './campaign-authority.js'

/**
 * What no job does for a campaign: start a scheduled one when its time comes,
 * and put a job back under one that lost its own
 * (docs/standards/newsletter.md → "Sending"). The same pass forgets the
 * signups nobody confirmed (`signup-sweep.ts`).
 *
 * Every worker runs this on its own timer and none of them leads. A start is a
 * conditional UPDATE that acts only on the rows it returned, and a revival a
 * window-bucketed queue key, so N replicas ticking together start a campaign
 * once and revive it once (horizontal-scaling invariants 2 and 3).
 */

type SweepDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: HumanAuthorityAdmission
  resolveEntitlements?: typeof resolveLiveEntitlementDecision
}

type DueCampaign = NewsletterCampaignSource

/**
 * Whether the person who scheduled the campaign still reads Clients in its
 * team, asked of the same authority the API asks: UOA's live answer where the
 * organisation is bound to it, the team's own membership where it is not.
 */
const schedulerStanding = async (
  deps: SweepDeps, campaign: DueCampaign, authority: PreparedSavedActorAuthority | null,
): Promise<'gone' | 'member' | 'unknown'> => {
  if (!campaign.sentByUserId || !authority) return 'gone'
  if (authority.decision.status === 'unavailable') return 'unknown'
  if (authority.decision.status !== 'allowed') return 'gone'
  const decision = deps.resolveEntitlements ? await deps.resolveEntitlements(deps.prisma, {
    organizationId: campaign.organizationId, userId: campaign.sentByUserId,
    uoaIdentity: authority.actorContext?.actionContext.uoaIdentity,
  }) : authority.decision
  if (decision.status === 'unavailable') return 'unknown'
  if (decision.status !== 'allowed') return 'gone'
  const member = await isLiveCommsTeamMember(deps.prisma, {
    organizationId: campaign.organizationId,
    teamId: campaign.teamId,
    uoaTeamRoles: decision.entitlements.kind === 'uoa' ? { ...decision.entitlements.teamRoles } : undefined,
    userId: campaign.sentByUserId,
  })
  return member ? 'member' : 'gone'
}

/** `scheduled` → `sending`, and its first job, in one transaction: started once, and never without a job. */
const startScheduledCampaign = async (
  prisma: PrismaClient, source: DueCampaign, authority: PreparedSavedActorAuthority,
): Promise<boolean> =>
  prisma.$transaction(async (tx) => {
    const campaignId = source.id
    await tx.$queryRaw(Prisma.sql`SELECT id FROM newsletter_campaigns WHERE id = ${campaignId}::uuid FOR UPDATE`)
    const current = await tx.newsletterCampaign.findUnique({ where: { id: campaignId }, select: {
      organizationId: true, teamId: true, sentByUserId: true, sendActorContext: true,
    } })
    if (!current || current.organizationId !== source.organizationId || current.teamId !== source.teamId
      || current.sentByUserId !== source.sentByUserId
      || (await authority.consume(tx, current.sendActorContext)).status !== 'allowed') return false
    const started = await tx.$executeRaw(Prisma.sql`
      UPDATE newsletter_campaigns
      SET status = 'sending', sent_at = now(), updated_at = now()
      WHERE id = ${campaignId}::uuid AND status = 'scheduled' AND scheduled_for <= now()
    `)
    if (started !== 1) return false
    await enqueueNewsletterSend(tx, { campaignId })
    return true
  })

export const startDueNewsletterCampaigns = async (deps: SweepDeps): Promise<void> => {
  const due = await deps.prisma.$queryRaw<DueCampaign[]>(Prisma.sql`
    SELECT id, organization_id AS "organizationId", team_id AS "teamId", sent_by_user_id AS "sentByUserId",
      send_actor_context AS "sendActorContext"
    FROM newsletter_campaigns
    WHERE status = 'scheduled' AND scheduled_for <= now()
    ORDER BY scheduled_for
    LIMIT 20
  `)
  for (const campaign of due) {
    // One campaign that cannot be started must not stand in front of the rest on every pass.
    try {
      const authority = await prepareNewsletterCampaignAuthority(deps.prisma, campaign, deps.humanAuthorityAdmission)
      const standing = await schedulerStanding(deps, campaign, authority)
      // No answer about the person is not a "no": the campaign waits for the next pass.
      if (standing === 'unknown') continue
      if (standing === 'member' && authority) await startScheduledCampaign(deps.prisma, campaign, authority)
      // The send was theirs to make. Without them it is a draft somebody else may send.
      else await deps.prisma.$transaction((tx) => returnScheduledNewsletterToDraft(tx, campaign.id))
    } catch (error) {
      console.error(`[worker.newsletter] scheduled campaign ${campaign.id} was not started`, error)
    }
  }
}

/**
 * A campaign still sending always has a live job: every path that leaves it
 * so — admission, a scheduled start, a batch, a pause — queues the next one
 * before it lets go, and a job that meets a pause waits in the queue. One with
 * none has lost its chain: every attempt failed, or the enqueue did. It is
 * found by its jobs, never by when the campaign was last written, because
 * opens and clicks write to a campaign whose chain may be long gone.
 *
 * Its new job is named by the ten minutes it falls in, so N replicas revive it
 * once, and a campaign whose job fails every time is tried once a horizon,
 * not once a tick.
 */
export const reviveStalledNewsletterCampaigns = async (prisma: PrismaClient): Promise<void> => {
  const stalled = await prisma.$queryRaw<Array<{ bucket: bigint; id: string }>>(Prisma.sql`
    SELECT c.id, floor(extract(epoch FROM now()) * 1000 / ${NEWSLETTER_STALLED_AFTER_MS})::bigint AS bucket
    FROM newsletter_campaigns c
    WHERE c.status = 'sending'
      AND NOT EXISTS (
        SELECT 1 FROM queue_jobs j
        WHERE j.topic = ${NEWSLETTER_SEND_TOPIC} AND j.payload->>'campaignId' = c.id::text
          AND ${queueJobLiveSql('j')}
      )
    ORDER BY c.updated_at
    LIMIT 50
  `)
  for (const { bucket, id } of stalled) {
    await enqueueQueueJob(prisma, {
      idempotencyKey: `newsletter-send:${id}:revive:${bucket}`,
      payload: { campaignId: id },
      topic: NEWSLETTER_SEND_TOPIC,
    })
  }
}

export const sweepNewsletterCampaigns = async (deps: SweepDeps): Promise<void> => {
  await startDueNewsletterCampaigns(deps)
  await reviveStalledNewsletterCampaigns(deps.prisma)
  await reviveStrandedPublicIntake(deps.prisma)
  await sweepNewsletterSignups(deps.prisma)
  // A contact form's lapsed marketing confirmations and year-old submissions, on the same tick.
  await sweepContactForms(deps.prisma)
}
