import type { Prisma } from '@prisma/client'
import {
  expireKnowledgePublicationReviews, KnowledgeConflictError, lockKnowledgePublicationReview,
  pendingKnowledgePublication,
} from '@nessie/knowledge'
import { isJsonRecord } from '@nessie/runtime'
import { APPROVAL_ACTIONS, type KnowledgePublicationReview } from '@nessie/schemas'
import type { CreateApprovalInput, PendingApprovalMatch } from './approval-request-create.js'

/** A metadata or placement edit can change the page revision without creating a version. */
export const reviewedKnowledgePublication = (
  page: { id: string; revision: number; spaceId: string; title: string;
    latestVersion?: { draftRevision?: number } | null },
  versionId: string,
) => {
  const review = { pageId: page.id, revision: page.revision, spaceId: page.spaceId,
    versionId, draftRevision: page.latestVersion?.draftRevision ?? 0 }
  return {
    context: { ...review, title: page.title },
    knowledgePublication: review,
    matches: ({ context }: PendingApprovalMatch) => context?.['pageId'] === review.pageId
      && context['spaceId'] === review.spaceId && context['revision'] === review.revision
      && context['versionId'] === versionId && (context['draftRevision'] ?? 0) === review.draftRevision,
  }
}

export const findPendingKnowledgePublication = async (
  tx: Prisma.TransactionClient, input: CreateApprovalInput & { matches: (pending: PendingApprovalMatch) => boolean },
  review: KnowledgePublicationReview,
) => {
  const organizationId = input.actorContext.tenant.organizationId
  if (!await lockKnowledgePublicationReview(tx, organizationId, review)) {
    throw new KnowledgeConflictError('This draft changed before publication could be requested.')
  }
  const where = pendingKnowledgePublication(organizationId, review.pageId)
  const prior = await tx.approvalRequest.findMany({ where, orderBy: { createdAt: 'asc' } })
  const exact = prior.find(row => row.action === input.action && row.expiresAt > new Date()
    && input.matches({ ...row, context: isJsonRecord(row.context) ? row.context : null }))
  const legacyIds = prior.filter(row => row.action === APPROVAL_ACTIONS.knowledgePagePublish).map(row => row.id)
  const expiredIds = prior.filter(row => row.id !== exact?.id && row.action !== APPROVAL_ACTIONS.knowledgePagePublish)
    .map(row => row.id)
  if (expiredIds.length) await expireKnowledgePublicationReviews(tx, { id: { in: expiredIds } })
  if (legacyIds.length) await expireKnowledgePublicationReviews(tx, { id: { in: legacyIds } }, 'review_required')
  if (!exact) return null
  const requester = input.requester
  const sameAsker = 'agentAccessCredentialId' in requester
    ? exact.agentAccessCredentialId === requester.agentAccessCredentialId
    : exact.agentId === requester.agentId && exact.channelId === input.channelId
  if (!sameAsker) throw new KnowledgeConflictError('Publication is already pending for this document.')
  return exact
}
