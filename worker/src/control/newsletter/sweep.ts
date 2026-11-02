import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob, queueJobLiveSql } from '@nessie/db'
import { resolveLiveEntitlementDecision, type HumanAuthorityAdmission,
  type PreparedSavedActorAuthority } from '@nessie/runtime'
import { NEWSLETTER_SEND_TOPIC, NEWSLETTER_SEND_FAILURES } from '@nessie/schemas'
import { enqueueNewsletterSend, isLiveCommsTeamMember } from '@nessie/team-admin'

import { completeCampaign } from './campaign.js'
import { settleStaleClaims } from './recipients.js'
import { NEWSLETTER_STALLED_AFTER_MS, NEWSLETTER_STALE_CLAIM_MS } from './pacing.js'
import { reviveStrandedPublicIntake } from './intake-recovery.js'
import { sweepContactForms } from '../contact/sweep.js'
import { sweepNewsletterSignups } from './signup-sweep.js'
import { loadNewsletterCampaignSource, prepareNewsletterCampaignAuthority, type NewsletterCampaignSource }
  from './campaign-authority.js'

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
      organizationId: true, teamId: true, currentSendAuthorityId: true, currentSendAuthority: true,
    } })
    if (!current || current.organizationId !== source.organizationId || current.teamId !== source.teamId
      || current.currentSendAuthorityId !== source.authorityEpochId
      || (await authority.consume(tx, current.currentSendAuthority?.actorContext)).status !== 'allowed') return false
    const started = await tx.$executeRaw(Prisma.sql`
      UPDATE newsletter_campaigns
      SET status = 'sending', sent_at = now(), updated_at = now()
      WHERE id = ${campaignId}::uuid AND status = 'scheduled' AND scheduled_for <= now()
    `)
    if (started !== 1) return false
    await enqueueNewsletterSend(tx, { campaignId, authorityEpochId: source.authorityEpochId })
    return true
  })

export const startDueNewsletterCampaigns = async (deps: SweepDeps): Promise<void> => {
  const due = await deps.prisma.$queryRaw<Array<{ id: string; authorityEpochId: string | null }>>(Prisma.sql`
    SELECT id, current_send_authority_id AS "authorityEpochId"
    FROM newsletter_campaigns
    WHERE status = 'scheduled' AND scheduled_for <= now()
    ORDER BY scheduled_for
    LIMIT 20
  `)
  for (const row of due) {
    // One campaign that cannot be started must not stand in front of the rest on every pass.
    try {
      if (!row.authorityEpochId) {
        await deps.prisma.newsletterCampaign.updateMany({ where: { id: row.id, status: 'scheduled',
          currentSendAuthorityId: null }, data: { status: 'sending', authorizationPause: 'required' } })
        continue
      }
      const campaign = await loadNewsletterCampaignSource(deps.prisma, row.id, row.authorityEpochId)
      if (!campaign) continue
      const authority = await prepareNewsletterCampaignAuthority(deps.prisma, campaign, deps.humanAuthorityAdmission)
      const standing = await schedulerStanding(deps, campaign, authority)
      // No answer about the person is not a "no": the campaign waits for the next pass.
      if (standing === 'unknown') continue
      if (standing === 'member' && authority) await startScheduledCampaign(deps.prisma, campaign, authority)
      // Missing original permission is held for an explicit person to review; never replace its source.
      else await deps.prisma.newsletterCampaign.updateMany({ where: { id: row.id, status: 'scheduled',
        currentSendAuthorityId: campaign.authorityEpochId },
      data: { status: 'sending', authorizationPause: 'required' } })
    } catch (error) {
      console.error(`[worker.newsletter] scheduled campaign ${row.id} was not started`, error)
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
  const stalled = await prisma.$queryRaw<Array<{ bucket: bigint; id: string; authorityEpochId: string }>>(Prisma.sql`
    SELECT c.id, c.current_send_authority_id AS "authorityEpochId",
      floor(extract(epoch FROM now()) * 1000 / ${NEWSLETTER_STALLED_AFTER_MS})::bigint AS bucket
    FROM newsletter_campaigns c
    WHERE c.status = 'sending' AND c.current_send_authority_id IS NOT NULL
      AND c.authorization_pause IS DISTINCT FROM 'required'
      AND NOT EXISTS (
        SELECT 1 FROM queue_jobs j
        WHERE j.topic = ${NEWSLETTER_SEND_TOPIC} AND j.payload->>'campaignId' = c.id::text
          AND j.payload->>'authorityEpochId' = c.current_send_authority_id::text
          AND ${queueJobLiveSql('j')}
      )
    ORDER BY c.updated_at
    LIMIT 50
  `)
  // A held campaign must still settle abandoned claims by their original Message-ID before a person can resume.
  const held = await prisma.newsletterCampaign.findMany({ where: { status: 'sending', authorizationPause: 'required', OR: [
    { recipients: { some: { state: 'sending', claimedAt: { lt: new Date(Date.now() - NEWSLETTER_STALE_CLAIM_MS) } } } },
    { recipients: { none: { state: { in: ['pending', 'sending'] } } } },
  ] },
    select: { id: true, currentSendAuthorityId: true }, take: 50, orderBy: { updatedAt: 'asc' } })
  for (const row of held) {
    await settleStaleClaims(prisma, row.id, NEWSLETTER_SEND_FAILURES.outcomeUnknown)
    await completeCampaign(prisma, row.id, row.currentSendAuthorityId ?? undefined)
  }
  for (const { bucket, id, authorityEpochId } of stalled) {
    await enqueueQueueJob(prisma, {
      idempotencyKey: `newsletter-send:${id}:${authorityEpochId}:revive:${bucket}`,
      payload: { campaignId: id, authorityEpochId },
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
