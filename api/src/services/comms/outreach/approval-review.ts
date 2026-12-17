import type { Prisma, PrismaClient } from '@prisma/client'
import { OutreachBatchApprovalContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { loadOutreachBatch, lockOutreachBatch, outreachBatchPreview, outreachSenderUsable, OutreachError } from '@nessie/team-admin'

type Refusal = 'OUTREACH_NOT_AUTHORIZED' | 'OUTREACH_RENDERING_STALE' | 'OUTREACH_REVISION_CONFLICT'

/** Freeze the review the presser saw; resolving a card never starts a new audience or translation. */
export const prepareOutreachApprovalReview = async (
  prisma: PrismaClient,
  context: Prisma.JsonValue,
  actor: AuthorizedActionContext,
  review: { expectedRevision: number } | undefined,
): Promise<{ context: Prisma.InputJsonObject } | { error: Refusal }> => {
  if (!review) return { error: 'OUTREACH_RENDERING_STALE' }
  const parsed = OutreachBatchApprovalContextSchema.safeParse(context)
  if (!parsed.success || actor.tenant.teamId !== parsed.data.teamId) {
    return { error: 'OUTREACH_REVISION_CONFLICT' }
  }
  const scope = { organizationId: actor.tenant.organizationId, teamId: parsed.data.teamId, userId: actor.actor.actorId }
  try {
    return await prisma.$transaction(async (tx) => {
      const batch = await lockOutreachBatch(tx, scope, parsed.data.batchId)
      if (batch.status !== 'proposed' || batch.revision !== review.expectedRevision) {
        return { error: 'OUTREACH_REVISION_CONFLICT' as const }
      }
      await outreachSenderUsable(tx, scope, batch.endpointId, { managersOnly: true })
      const audience = batch.audienceProgress as { byUserId?: string } | null
      if (batch.audienceState !== 'ready' || audience?.byUserId !== actor.actor.actorId) {
        return { error: 'OUTREACH_RENDERING_STALE' as const }
      }
      const preview = await outreachBatchPreview(tx, scope, batch.id)
      return { context: { ...(context as Prisma.InputJsonObject), preview,
        reviewedRevision: review.expectedRevision } }
    })
  } catch (error) {
    if (error instanceof OutreachError) return { error: error.code === 'OUTREACH_SENDER_UNAVAILABLE'
      ? 'OUTREACH_NOT_AUTHORIZED' : 'OUTREACH_REVISION_CONFLICT' }
    throw error
  }
}

/** Show the same renderings and revision that the decision writer will fence. */
export const readOutreachApprovalReview = async (
  prisma: PrismaClient, context: Prisma.JsonValue, actor: AuthorizedActionContext,
) => {
  const parsed = OutreachBatchApprovalContextSchema.safeParse(context)
  if (!parsed.success || actor.tenant.teamId !== parsed.data.teamId) return null
  const scope = { organizationId: actor.tenant.organizationId, teamId: parsed.data.teamId, userId: actor.actor.actorId }
  try {
    const batch = await loadOutreachBatch(prisma, scope, parsed.data.batchId)
    const review = await prepareOutreachApprovalReview(prisma, context, actor, { expectedRevision: batch.revision })
    return 'context' in review ? { revision: batch.revision, preview: review.context.preview } : null
  } catch (error) {
    if (error instanceof OutreachError) return null
    throw error
  }
}
