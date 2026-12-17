import { updateApprovalCardsStatus } from '@nessie/db'
import { APPROVAL_ACTIONS, type KnowledgePublicationReview } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import { currentVersionOrder } from './version-order.js'

export const pendingKnowledgePublication = (organizationId: string, pageId: string) =>
  ({
    organizationId, status: 'pending',
    action: { in: [APPROVAL_ACTIONS.knowledgePagePublish, APPROVAL_ACTIONS.knowledgePagePublishV2] },
    context: { path: ['pageId'], equals: pageId },
  }) satisfies Prisma.ApprovalRequestWhereInput

/** Hold the same page lock as the writer through approval creation or resolution. */
export const lockKnowledgePublicationReview = async (
  tx: Prisma.TransactionClient, organizationId: string, review: KnowledgePublicationReview,
): Promise<boolean> => {
  await tx.$queryRaw`SELECT id FROM knowledge_pages
    WHERE id = ${review.pageId}::uuid AND organization_id = ${organizationId}::uuid FOR NO KEY UPDATE`
  const page = await tx.knowledgePage.findFirst({
    where: { id: review.pageId, organizationId, spaceId: review.spaceId,
      deletedAt: null, status: { not: 'archived' }, revision: review.revision },
    select: { publishedVersionId: true, versions: { orderBy: currentVersionOrder, take: 1,
      select: { id: true, draftRevision: true } } },
  })
  const latest = page?.versions[0]
  return Boolean(latest && latest.id === review.versionId && latest.id !== page?.publishedVersionId
    && latest.draftRevision === (review.draftRevision ?? 0))
}

/**
 * An approval ID and its cards only ever name one review. Superseding ends
 * that review in its original conversations. A later explicit request opens
 * a fresh card for the new draft's bytes.
 */
export const expireKnowledgePublicationReviews = async (
  tx: Prisma.TransactionClient, where: Prisma.ApprovalRequestWhereInput, outcome: 'changed' | 'review_required' = 'changed',
): Promise<void> => {
  const changed = await tx.approvalRequest.updateManyAndReturn({
    where: { AND: [where, { status: 'pending' }] },
    data: { status: 'expired', documentPublicationOutcome: outcome, resolvedAt: new Date(),
      resolutionNote: 'Draft changed. Request publication again to review the current draft.' },
    select: { id: true },
  })
  for (const { id } of changed) {
    await updateApprovalCardsStatus(tx, { approvalId: id, status: 'expired' })
  }
}

export const invalidateKnowledgePublication = (
  tx: Prisma.TransactionClient, page: { organizationId: string; id: string },
) => expireKnowledgePublicationReviews(tx, pendingKnowledgePublication(page.organizationId, page.id))
