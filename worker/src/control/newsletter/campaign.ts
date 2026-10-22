import { Prisma, type PrismaClient } from '@prisma/client'
import type { NewsletterPauseReason } from '@nessie/schemas'
import { enqueueNewsletterSend } from '@nessie/team-admin'

import { newsletterPauseMs } from './pacing.js'

/**
 * A campaign's own state while it is being sent: whether work is left, the
 * pause, and the end (docs/standards/newsletter.md → "Sending").
 */

export type CampaignProgress = {
  /** Rows still `sending`: another worker's live batch, or claims not yet past the horizon. */
  currentSendAuthorityId: string | null
  authorizationPause: string | null
  hasClaimed: boolean
  hasPending: boolean
  /** How far `paused_until` is ahead of the database's clock; 0 when the campaign is not paused. */
  pausedForMs: number
  status: string
}

export const readCampaignProgress = async (
  prisma: PrismaClient,
  campaignId: string,
): Promise<CampaignProgress | null> => {
  const rows = await prisma.$queryRaw<CampaignProgress[]>(Prisma.sql`
    SELECT c.status, c.current_send_authority_id AS "currentSendAuthorityId",
      c.authorization_pause AS "authorizationPause",
      GREATEST(COALESCE(extract(epoch FROM c.paused_until - now()) * 1000, 0), 0)::float8 AS "pausedForMs",
      EXISTS (SELECT 1 FROM newsletter_recipients r
        WHERE r.campaign_id = c.id AND r.state = 'pending') AS "hasPending",
      EXISTS (SELECT 1 FROM newsletter_recipients r
        WHERE r.campaign_id = c.id AND r.state = 'sending') AS "hasClaimed"
    FROM newsletter_campaigns c
    WHERE c.id = ${campaignId}::uuid
  `)
  return rows[0] ?? null
}

export type CampaignPause =
  /** Wait twice as long as it has been since a message was last accepted (`newsletterPauseMs`). */
  | { reason: NewsletterPauseReason; wait: 'growing' }
  | { reason: NewsletterPauseReason; wait: 'fixed'; ms: number }

/**
 * Stops the campaign until a moment on the database's clock and queues the
 * job that resumes it, in one transaction: a pause never exists without the
 * job that ends it. A pause already set for longer is kept.
 */
export const pauseCampaign = async (
  prisma: PrismaClient,
  campaignId: string,
  pause: CampaignPause,
  authorityEpochId?: string,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const [idle] = pause.wait === 'fixed' ? [] : await tx.$queryRaw<Array<{ idleMs: number }>>(Prisma.sql`
      SELECT (extract(epoch FROM now() - COALESCE(
        (SELECT max(r.sent_at) FROM newsletter_recipients r WHERE r.campaign_id = c.id),
        c.sent_at, now()
      )) * 1000)::float8 AS "idleMs"
      FROM newsletter_campaigns c
      WHERE c.id = ${campaignId}::uuid
    `)
    const waitMs = pause.wait === 'fixed' ? pause.ms : newsletterPauseMs(idle?.idleMs ?? 0)
    const paused = await tx.$executeRaw(Prisma.sql`
      UPDATE newsletter_campaigns
      SET paused_until = GREATEST(COALESCE(paused_until, now()), now() + (${waitMs} * interval '1 millisecond')),
          pause_reason = ${pause.reason}, updated_at = now()
      WHERE id = ${campaignId}::uuid AND status = 'sending'
        AND current_send_authority_id IS NOT DISTINCT FROM ${authorityEpochId ?? null}::uuid
        AND authorization_pause IS DISTINCT FROM 'required'
    `)
    // A second past the pause, so the job that resumes it never arrives to find it still paused.
    if (paused === 1) await enqueueNewsletterSend(tx, { campaignId, authorityEpochId, delayMs: waitMs + 1_000 })
  })
}

/**
 * The campaign is `sent` once no row is waiting or held, decided and written
 * by one statement: a row another worker still holds keeps it open, and two
 * workers finishing together complete it once.
 */
export const completeCampaign = async (
  prisma: PrismaClient, campaignId: string, authorityEpochId?: string,
): Promise<boolean> => {
  const completed = await prisma.$executeRaw(Prisma.sql`
    UPDATE newsletter_campaigns c
    SET status = 'sent', completed_at = now(), paused_until = NULL, pause_reason = NULL, updated_at = now()
    WHERE c.id = ${campaignId}::uuid AND c.status = 'sending'
      AND c.current_send_authority_id IS NOT DISTINCT FROM ${authorityEpochId ?? null}::uuid
      AND NOT EXISTS (
        SELECT 1 FROM newsletter_recipients r
        WHERE r.campaign_id = c.id AND r.state IN ('pending', 'sending')
      )
  `)
  return completed === 1
}
