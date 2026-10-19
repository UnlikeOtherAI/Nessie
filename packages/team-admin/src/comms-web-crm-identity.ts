import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_ATTENTION_ALERT_TOPIC,
  CommsAttentionAlertJobPayloadSchema,
  type WebsiteChatCrmIdentityProblem,
} from '@nessie/schemas'

/*
 * A website chat's CRM capture that stops says so
 * (docs/standards/capability-health-alerts.md;
 * docs/plans/2026-10-16-website-chat/api.md → "The CRM capture"). Visitors are
 * written to the CRM as one person, the widget's CRM identity; when the capture
 * finds that person can no longer act for the team, the widget records why and
 * since when, and the channel's owner or admin managers are told once. Nothing
 * here clears it: only such a manager taking the CRM identity over does, on
 * the widget's page.
 */

/** The alert's dedupe key: one per transition into a problem. */
export const websiteChatCrmIdentityAlertKey = (endpointId: string, healthRevision: number): string =>
  `clients-attention:website-chat-crm:${endpointId}:${healthRevision}`

/**
 * Records the problem and queues its one alert, in one transaction, for
 * the one caller that made the transition. The update matches only while the
 * widget still names the CRM identity the capture acted for and has no problem
 * recorded, so a capture racing a take-over, or a second refused capture,
 * writes nothing and alerts nobody. Returns the new health revision, or null.
 */
export const claimWebsiteChatCrmIdentityProblem = (
  prisma: PrismaClient,
  input: { endpointId: string; crmIdentityUserId: string; reason: WebsiteChatCrmIdentityProblem; now: Date },
): Promise<number | null> => prisma.$transaction(async (tx) => {
  const claimed = await tx.commsWebsiteChatWidget.updateMany({
    where: { endpointId: input.endpointId, crmIdentityUserId: input.crmIdentityUserId, crmIdentityProblem: null },
    data: {
      crmIdentityProblem: input.reason,
      crmIdentityProblemAt: input.now,
      crmIdentityHealthRevision: { increment: 1 },
    },
  })
  if (claimed.count !== 1) return null
  // The update holds the row until commit, so this reads the revision it wrote.
  const { crmIdentityHealthRevision: healthRevision } = await tx.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: input.endpointId }, select: { crmIdentityHealthRevision: true },
  })
  await enqueueQueueJob(tx, {
    topic: COMMS_ATTENTION_ALERT_TOPIC,
    payload: CommsAttentionAlertJobPayloadSchema.parse({
      reason: 'crm_identity_lost', endpointId: input.endpointId, healthRevision,
    }),
    idempotencyKey: websiteChatCrmIdentityAlertKey(input.endpointId, healthRevision),
    // This alert is the transition's only signal: it is retried for longer
    // than a deploy's overlap, while a replica built before this reason
    // exists could still pick the job up and refuse its payload.
    maxAttempts: 12,
  })
  return healthRevision
})
