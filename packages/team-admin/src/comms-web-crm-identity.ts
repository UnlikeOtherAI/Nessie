import type { PrismaClient } from '@prisma/client'
import type { WebsiteChatCrmIdentityProblem } from '@nessie/schemas'

/*
 * A website chat's CRM capture that stops says so
 * (docs/standards/capability-health-alerts.md;
 * docs/plans/2026-10-16-website-chat/api.md → "When the CRM identity stops").
 * Visitors are written to the CRM as one person, the widget's CRM identity;
 * when the capture finds that person can no longer act for the team, the
 * widget records why and since when, and its page says so. Nothing here clears
 * it: only a manager taking the CRM identity over does, on the widget's page.
 *
 * The managers' bell alert for it (`crm_identity_lost`) is read from this
 * release and first written in the next: two builds overlap on one database,
 * and the older build's worker refuses the reason while its bell cannot show it
 * (docs/standards/horizontal-scaling/storage-and-realtime.md → "A new
 * persisted value is read one release before it is written").
 */

/** The alert's dedupe key: one per transition into a problem. */
export const websiteChatCrmIdentityAlertKey = (endpointId: string, healthRevision: number): string =>
  `clients-attention:website-chat-crm:${endpointId}:${healthRevision}`

/**
 * Records the problem for the one caller that made the transition, advancing
 * the health revision its alert will be keyed by. The update matches only
 * while the widget still names the CRM identity the capture acted for and has
 * no problem recorded, so a capture racing a take-over, or a second refused
 * capture, writes nothing. Returns whether this call recorded it.
 */
export const claimWebsiteChatCrmIdentityProblem = async (
  prisma: PrismaClient,
  input: { endpointId: string; crmIdentityUserId: string; reason: WebsiteChatCrmIdentityProblem; now: Date },
): Promise<boolean> => {
  const claimed = await prisma.commsWebsiteChatWidget.updateMany({
    where: { endpointId: input.endpointId, crmIdentityUserId: input.crmIdentityUserId, crmIdentityProblem: null },
    data: {
      crmIdentityProblem: input.reason,
      crmIdentityProblemAt: input.now,
      crmIdentityHealthRevision: { increment: 1 },
    },
  })
  return claimed.count === 1
}
