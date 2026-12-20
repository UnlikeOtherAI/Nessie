import { createHash } from 'node:crypto'
import { projectInTeamWhere, selectedTeamIdOf, stableStringify, writeAuditEntryInTransaction, teamViewerOf } from '@nessie/db'
import { currentVersionOrder } from '@nessie/knowledge'
import { APPROVAL_ACTIONS, parseProjectId, type AuthorizedActionContext } from '@nessie/schemas'
import type { ApprovalRequest, Prisma, PrismaClient } from '@prisma/client'
import { approvalDecisionRefusal } from './approval-eligibility.js'
import { pairedApprovalWhere } from './approval-visibility.js'
import { documentPublicationPolicy } from './knowledge-document-policy.js'
import { lockPairedApprovalActor, PairedApprovalAuthorityError } from './mcp-agent/approval-authority.js'
import { checkPolicy } from './policy.js'
import { ticketCodingDecisionCurrent } from './ticket-coding-decision-review.js'

import { preparePublicationAttachmentDigest, publicationReceiptFields, publicationReviewSchema, publicationVersionHash,
  type ApprovalFileReader } from './approval-publication-receipt.js'

export type PairedApprovalDecision = { expectedVersionId?: string; files?: ApprovalFileReader }

type PairedApprovalError = NonNullable<Awaited<ReturnType<typeof approvalDecisionRefusal>>>
  | 'APPROVAL_AUTHORITY_DENIED' | 'APPROVAL_VERSION_CONFLICT' | 'DOCUMENT_REVIEW_REQUIRED' | 'EXPIRED'
type PairedApprovalClaim = { count: number } | { error: PairedApprovalError }
type PublicationReview = { versionId: string; versionHash: string | null } | { error: PairedApprovalError }

export const approvalPolicyAllows = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  approval: Pick<ApprovalRequest, 'agentId' | 'channelId' | 'projectId'>,
  action: 'read' | 'resolve',
) => {
  const policy = await checkPolicy(tx, { ...actor, tenant: { ...actor.tenant,
    projectId: approval.projectId ? parseProjectId(approval.projectId) : undefined } }, 'approval', action, {
    agentId: approval.agentId ?? undefined, channelId: approval.channelId ?? undefined,
  })
  return policy.allowed || policy.reasonCode === 'NO_MATCHING_ALLOW'
}

const hash = (value: unknown) => createHash('sha256').update(stableStringify(value)).digest('hex')

/** The pinned page and version must still be in the selected team. */
const inspectPublication = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, approval: ApprovalRequest,
  resolution: 'approved' | 'rejected', expectedVersionId: string | undefined,
): Promise<PublicationReview> => {
  const parsed = publicationReviewSchema.safeParse(approval.context)
  if (!parsed.success) return { error: 'DOCUMENT_REVIEW_REQUIRED' as const }
  const review = parsed.data
  if (expectedVersionId && expectedVersionId !== review.versionId) return { error: 'APPROVAL_VERSION_CONFLICT' as const }
  const page = await tx.knowledgePage.findFirst({
    where: { id: review.pageId, organizationId: approval.organizationId, deletedAt: null,
      project: { is: projectInTeamWhere(selectedTeamIdOf(actor.tenant), teamViewerOf(actor)) } },
    select: { id: true, projectId: true, revision: true, spaceId: true, status: true,
      space: { select: { ownerAgentId: true, userId: true } },
      versions: { orderBy: currentVersionOrder, take: 1, select: { id: true, draftRevision: true } } },
  })
  const version = page && await tx.knowledgePageVersion.findFirst({
    where: { id: review.versionId, pageId: page.id }, select: publicationReceiptFields,
  })
  const versionHash = version ? await publicationVersionHash(tx, approval.organizationId, version) : null
  if (resolution === 'rejected') return { versionId: review.versionId, versionHash }
  if (!page || !versionHash || page.spaceId !== review.spaceId || page.revision !== review.revision
    || page.status === 'archived' || page.versions[0]?.id !== review.versionId
    || page.versions[0].draftRevision !== (review.draftRevision ?? 0)) {
    return { error: 'APPROVAL_VERSION_CONFLICT' as const }
  }
  if (!(await documentPublicationPolicy(tx, actor, page, page.space)).allowed) {
    return { error: 'APPROVAL_AUTHORITY_DENIED' as const }
  }
  return { versionId: review.versionId, versionHash }
}

export const claimPairedApproval = async (
  prisma: PrismaClient, initial: ApprovalRequest, actor: AuthorizedActionContext,
  resolution: 'approved' | 'rejected', where: Prisma.ApprovalRequestWhereInput,
  data: Prisma.ApprovalRequestUpdateManyMutationInput, { expectedVersionId, files }: PairedApprovalDecision,
): Promise<PairedApprovalClaim> => {
  const review = initial.action === APPROVAL_ACTIONS.knowledgePagePublishV2
    && publicationReviewSchema.safeParse(initial.context)
  if (review && review.success && (!expectedVersionId || expectedVersionId === review.data.versionId)) {
    await preparePublicationAttachmentDigest(prisma, actor, review.data, files)
  }
  return prisma.$transaction(tx => claimLockedApproval(tx, initial, actor, resolution, where, data, expectedVersionId))
}

const claimLockedApproval = async (
  tx: Prisma.TransactionClient, initial: ApprovalRequest, actor: AuthorizedActionContext,
  resolution: 'approved' | 'rejected', where: Prisma.ApprovalRequestWhereInput,
  data: Prisma.ApprovalRequestUpdateManyMutationInput, expectedVersionId?: string,
): Promise<PairedApprovalClaim> => {
  const isTicketDecision = initial.action === APPROVAL_ACTIONS.ticketCodingDecision
  // The web decision and the coordination writer take the writer fence before the approval row.
  if (isTicketDecision && !await ticketCodingDecisionCurrent(tx, initial, actor)) {
    return { error: 'APPROVER_REQUIRED' as const }
  }
  const review = initial.action === APPROVAL_ACTIONS.knowledgePagePublishV2
    && publicationReviewSchema.safeParse(initial.context)
  if (review && review.success) await tx.$queryRaw`SELECT id FROM knowledge_pages
    WHERE id = ${review.data.pageId}::uuid AND organization_id = ${initial.organizationId}::uuid FOR NO KEY UPDATE`
  await tx.$queryRaw`SELECT id FROM approval_requests WHERE id = ${initial.id}::uuid FOR UPDATE`
  let current
  try {
    current = await lockPairedApprovalActor(tx, actor)
  } catch (error) {
    if (error instanceof PairedApprovalAuthorityError) return { error: error.code }
    throw error
  }
  const approval = await tx.approvalRequest.findFirst({ where: {
    id: initial.id, organizationId: current.tenant.organizationId, AND: [pairedApprovalWhere(current)],
  } })
  if (!approval || !await approvalPolicyAllows(tx, current, approval, 'resolve')) {
    return { error: 'APPROVAL_AUTHORITY_DENIED' as const }
  }
  if (approval.status !== 'pending') return { count: 0 }
  if (approval.expiresAt <= new Date()) return { error: 'EXPIRED' as const }
  const refusal = await approvalDecisionRefusal(tx, approval, current)
  if (refusal) return { error: refusal }
  if (approval.action !== initial.action || hash(approval.context) !== hash(initial.context)) {
    return { error: 'APPROVAL_VERSION_CONFLICT' as const }
  }
  if (isTicketDecision && (approval.teamId !== initial.teamId || approval.projectId !== initial.projectId
    || approval.taskId !== initial.taskId || approval.requiredApproverUserId !== initial.requiredApproverUserId)) {
    return { error: 'APPROVER_REQUIRED' as const }
  }
  const target = approval.action === APPROVAL_ACTIONS.knowledgePagePublishV2
    ? await inspectPublication(tx, current, approval, resolution, expectedVersionId) : null
  if (target && 'error' in target) return target
  if (!target && expectedVersionId) return { error: 'APPROVAL_VERSION_CONFLICT' }
  const result = await tx.approvalRequest.updateMany({ where, data: { ...data,
    ...('effectActorContext' in data ? { effectActorContext: current as Prisma.InputJsonValue } : {}),
  } })
  // Legacy publication requests close for a new review, just as in the web flow.
  if (result.count && data.status !== 'expired') await writeAuditEntryInTransaction(tx, {
    organizationId: approval.organizationId, teamId: current.tenant.teamId, projectId: approval.projectId,
    actorType: 'user', actorId: current.actor.actorId, resourceType: 'approval', resourceId: approval.id,
    action: resolution === 'approved' ? 'approval.approved' : 'approval.rejected', outcome: 'success',
    requestId: current.actionContext.requestId, metadata: {
      actorUserId: current.actor.actorId, agentCredentialId: current.actionContext.agentCredentialId!,
      via: 'mcp_agent_credential', resolution, action: approval.action,
      argsHash: approval.argsHash, contextHash: hash(data.context ?? approval.context), ...target,
    },
  })
  return result
}
