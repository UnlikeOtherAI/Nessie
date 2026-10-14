import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { enqueueNewsletterSend, isLiveCommsTeamMember, returnScheduledNewsletterToDraft } from '@nessie/team-admin'

import { NEWSLETTER_STALLED_AFTER_MS } from './pacing.js'

/**
 * What no job does for a campaign: start a scheduled one when its time comes,
 * and put a job back under one that lost its own
 * (docs/standards/newsletter.md → "Sending").
 *
 * Every worker runs this on its own timer and none of them leads. Each write
 * is a conditional UPDATE that acts only on the rows it returned, so N replicas
 * ticking together start a campaign once and revive it once
 * (horizontal-scaling invariant 2).
 */

type SweepDeps = {
  prisma: PrismaClient
  resolveEntitlements?: typeof resolveLiveEntitlementDecision
}

type DueCampaign = { id: string; organizationId: string; sentByUserId: string | null; teamId: string }

/**
 * Whether the person who scheduled the campaign still reads Clients in its
 * team, asked of the same authority the API asks: UOA's live answer where the
 * organisation is bound to it, the team's own membership where it is not.
 */
const schedulerStanding = async (deps: SweepDeps, campaign: DueCampaign): Promise<'gone' | 'member' | 'unknown'> => {
  if (!campaign.sentByUserId) return 'gone'
  const decision = await (deps.resolveEntitlements ?? resolveLiveEntitlementDecision)(deps.prisma, {
    allowStoredIdentity: true, organizationId: campaign.organizationId, userId: campaign.sentByUserId,
  })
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
const startScheduledCampaign = async (prisma: PrismaClient, campaignId: string): Promise<boolean> =>
  prisma.$transaction(async (tx) => {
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
    SELECT id, organization_id AS "organizationId", team_id AS "teamId", sent_by_user_id AS "sentByUserId"
    FROM newsletter_campaigns
    WHERE status = 'scheduled' AND scheduled_for <= now()
    ORDER BY scheduled_for
    LIMIT 20
  `)
  for (const campaign of due) {
    // One campaign that cannot be started must not stand in front of the rest on every pass.
    try {
      const standing = await schedulerStanding(deps, campaign)
      // No answer about the person is not a "no": the campaign waits for the next pass.
      if (standing === 'unknown') continue
      if (standing === 'member') await startScheduledCampaign(deps.prisma, campaign.id)
      // The send was theirs to make. Without them it is a draft somebody else may send.
      else await deps.prisma.$transaction((tx) => returnScheduledNewsletterToDraft(tx, campaign.id))
    } catch (error) {
      console.error(`[worker.newsletter] scheduled campaign ${campaign.id} was not started`, error)
    }
  }
}

/**
 * A campaign still sending whose pause, if it had one, ended longer ago than a
 * live chain of jobs ever leaves it untouched, and which nothing has written
 * to since, has no job. The touch that claims it is also what spaces the
 * attempts: one a horizon, not one a tick.
 */
export const reviveStalledNewsletterCampaigns = async (prisma: PrismaClient): Promise<void> => {
  const horizon = Prisma.sql`now() - (${NEWSLETTER_STALLED_AFTER_MS} * interval '1 millisecond')`
  const stalled = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE newsletter_campaigns
    SET updated_at = now()
    WHERE id IN (
      SELECT id FROM newsletter_campaigns
      WHERE status = 'sending' AND (paused_until IS NULL OR paused_until < ${horizon})
        AND updated_at < ${horizon}
      ORDER BY updated_at
      LIMIT 50
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id
  `)
  for (const { id } of stalled) await enqueueNewsletterSend(prisma, { campaignId: id })
}

export const sweepNewsletterCampaigns = async (deps: SweepDeps): Promise<void> => {
  await startDueNewsletterCampaigns(deps)
  await reviveStalledNewsletterCampaigns(deps.prisma)
}
