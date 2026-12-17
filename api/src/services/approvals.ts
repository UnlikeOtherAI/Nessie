import { expireKnowledgePublicationReviews, lockKnowledgePublicationReview } from '@nessie/knowledge'
import { ticketCodingDecisionCurrent } from './ticket-coding-decision-review.js'
import { approvalVisibilityWhere } from './approval-visibility.js'
export { approvalVisibilityWhere } from './approval-visibility.js'
import { consumeActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { prepareRunOwnerGrant } from './run-owner-authority.js'
import { isAdminRole } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  APPROVAL_ACTIONS,
  KnowledgePublicationReviewSchema,
  buildPage,
  decodeKeysetCursor,
  isFinanceProposalApprovalAction,
  resolvePageLimit,
  type PaginationDirection,
} from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { assertTicketPublicationApprovable, mapApprovalRequest, settleCommsRecordApprovalDeclined,
  settleCommsServiceApprovalDeclined }
  from '@nessie/team-admin'
import { deliverApprovalEffect } from './approval-effect-delivery.js'
import type { ApprovalEffectServices } from './approval-effects.js'
import { rejectOutreachBatchForApproval } from './comms/outreach/effect.js'
import { prepareOutreachApprovalReview } from './comms/outreach/approval-review.js'
import {
  drainTerminalizedRun,
  PARKED_RUN_APPROVAL_ACTIONS,
  terminalizeExpiredToolApproval,
  terminalizeWaitingApprovalRunInTransaction,
  type TerminalizedApprovalRun,
} from './approval-resume.js'

import { emitAuditEvent } from './audit.js'
import { deepCrmApproverRefusal } from './deepcrm-readiness.js'

// The approval creator — the advisory-locked, deduplicating, ceiling-checked
// open — lives in `@nessie/team-admin` so the worker's own doors (the PA
// tools and the run's tool gate) open requests
// through the same implementation instead of four drifted copies; it is
// re-exported here so routes, MCP tools and tests keep one import site, the
// same pattern `policy.ts` uses for `checkPolicy`.
export {
  APPROVAL_EXPIRY_EXTERNAL_ACCOUNT_MS,
  APPROVAL_EXPIRY_SUSPENDED_RUN_MS,
  APPROVAL_EXPIRY_UNATTENDED_MS,
  createApprovalRequestOnce,
  PENDING_APPROVALS_PER_REQUESTER,
  TooManyPendingApprovalsError,
} from '@nessie/team-admin'
export type { ApprovalRequester, CreateApprovalInput } from '@nessie/team-admin'

/** Fixed status only; the pinned preview owns all draft and screenshot disclosure. */
const withTicketPublicationStatus = <T extends { context: Prisma.JsonValue }>(
  row: T & { ticketCommentPublication?: { state: string; commentId: string | null } | null },
): T => row.ticketCommentPublication?.state === 'unknown' ? {
  ...row, context: { ...(row.context && typeof row.context === 'object' && !Array.isArray(row.context)
    ? row.context : {}), publicationUnconfirmed: true },
} : ['posted', 'completed'].includes(row.ticketCommentPublication?.state ?? '') ? {
  ...row, context: { ...(row.context && typeof row.context === 'object' && !Array.isArray(row.context)
    ? row.context : {}), publicationPosted: true,
    ...(row.ticketCommentPublication?.state === 'completed' && row.ticketCommentPublication.commentId === null
      ? { publicationNotCopied: true } : {}) },
} : row

export const listApprovalRequests = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  filters?: {
    status?: string
    action?: string
    agentId?: string
    channelId?: string
    cursor?: string
    direction?: PaginationDirection
    limit?: number
  },
) => {
  const limit = resolvePageLimit(filters?.limit)
  const where: Record<string, unknown> = {
    organizationId: actorContext.tenant.organizationId,
    AND: [approvalVisibilityWhere(actorContext)],
  }
  if (filters?.status) where['status'] = filters.status
  if (filters?.action) where['action'] = filters.action === APPROVAL_ACTIONS.knowledgePagePublish
    ? { in: [filters.action, APPROVAL_ACTIONS.knowledgePagePublishV2] } : filters.action
  if (filters?.agentId) where['agentId'] = filters.agentId
  if (filters?.channelId) where['channelId'] = filters.channelId

  // The total is counted against the same filters but before the cursor is
  // applied: "26–50 of 134" has to mean 134 matching records, not 134 records
  // after the one this page starts at.
  const total = await prisma.approvalRequest.count({ where: where as Prisma.ApprovalRequestWhereInput })

  const parsed = decodeKeysetCursor(filters?.cursor)
  const backwards = filters?.direction === 'backward'
  if (parsed) {
    where['OR'] = [
      { createdAt: { [backwards ? 'gt' : 'lt']: parsed.createdAt } },
      { createdAt: parsed.createdAt, id: { [backwards ? 'gt' : 'lt']: parsed.id } },
    ]
  }

  const approvals = await prisma.approvalRequest.findMany({
    where: where as Prisma.ApprovalRequestWhereInput,
    orderBy: backwards
      ? [{ createdAt: 'asc' }, { id: 'asc' }]
      : [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: { ticketCommentPublication: { select: { state: true, commentId: true } } },
  })

  const page = buildPage({
    direction: filters?.direction,
    hasCursor: Boolean(parsed),
    limit,
    rows: approvals,
    total,
  })

  return {
    data: page.data.map(row => mapApprovalRequest(withTicketPublicationStatus(row))),
    meta: page.meta,
  }
}

export const getApprovalRequest = async (
  prisma: PrismaClient,
  approvalId: string,
  actorContext: AuthorizedActionContext,
) => {
  const approval = await prisma.approvalRequest.findFirst({
    where: {
      id: approvalId,
      organizationId: actorContext.tenant.organizationId,
      AND: [approvalVisibilityWhere(actorContext)],
    },
    include: { ticketCommentPublication: { select: { state: true, commentId: true } } },
  })
  const personId = actorContext.actor.actorType === 'user' && !actorContext.actionContext.agentCredentialId &&
    !actorContext.actionContext.machinePurpose ? actorContext.actor.actorId : undefined
  return approval ? mapApprovalRequest(withTicketPublicationStatus(approval), personId) : null
}

/** A request retired before a human decision still points the reader to a fresh review. */
const needsDocumentReview = (approval: {
  status: string; documentPublicationOutcome: string | null; resolverId: string | null
}): boolean => approval.status === 'expired'
  && (approval.documentPublicationOutcome === 'changed'
    || (approval.documentPublicationOutcome === 'review_required' && approval.resolverId === null))

export const resolveApprovalRequest = async (
  prisma: PrismaClient,
  approvalId: string,
  actorContext: AuthorizedActionContext,
  resolution: 'approved' | 'rejected',
  note?: string,
  humanAuthority?: HumanAuthorityAdmission,
  services: ApprovalEffectServices = {},
  outreachReview?: { expectedRevision: number },
) => {
  const approval = await prisma.approvalRequest.findFirst({
    where: {
      id: approvalId,
      organizationId: actorContext.tenant.organizationId,
      // Resolving is a stronger act than reading, so it takes the same gate:
      // an org member with no line of sight to the channel must not be able to
      // approve an agent action inside it.
      AND: [approvalVisibilityWhere(actorContext)],
    },
  })

  if (!approval) return null
  if (isFinanceProposalApprovalAction(approval.action))
    return { error: 'FINANCE_REVIEW_REQUIRED' as const, approval: mapApprovalRequest(approval) }
  // A message to customers, one or a batch, is sent on a person's own press, never a paired program's.
  if (resolution === 'approved'
    && (approval.toolName?.startsWith('adgoes_') || approval.toolName === 'clients_reply' || approval.action === APPROVAL_ACTIONS.clientsBatchSend)
    && (actorContext.actor.actorType !== 'user' || actorContext.actionContext.agentCredentialId)) {
    return { error: 'APPROVER_REQUIRED' as const, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) }
  }
  if ((approval.action === APPROVAL_ACTIONS.clientsRecordApply || approval.toolName === 'dev_thread_provision'
    || approval.action === APPROVAL_ACTIONS.ticketCodingDecision)
    && (actorContext.actor.actorType !== 'user' || actorContext.actionContext.agentCredentialId
      || actorContext.actionContext.machinePurpose)) {
    return { error: 'APPROVER_REQUIRED' as const, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) }
  }

  if (needsDocumentReview(approval)) {
    return { error: 'DOCUMENT_REVIEW_REQUIRED' as const, approval: mapApprovalRequest(approval) }
  }
  if (approval.status !== 'pending') {
    return { error: 'ALREADY_RESOLVED' as const, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) }
  }

  // Requester cannot approve their own request
  if (approval.requesterId === actorContext.actor.actorId) {
    return { error: 'SELF_APPROVAL' as const, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) }
  }

  // An exact required approver outranks every other visibility rule. Approval
  // visibility otherwise reaches any member who can read a public channel, so
  // without this a colleague could authorise an email sent in your name.
  if (
    approval.requiredApproverUserId
    && approval.requiredApproverUserId !== actorContext.actor.actorId
  ) {
    return { error: 'APPROVER_REQUIRED' as const, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) }
  }

  // DeepCRM decides who may answer each of its elicitations, and the
  // continuation is signed as the presser: a confirmation is the person the
  // run acted for; an approval is a different team admin or owner.
  if (approval.action === APPROVAL_ACTIONS.deepCrmToolContinue) {
    const refusal = deepCrmApproverRefusal(approval, actorContext)
    if (refusal) return { error: refusal, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) }
  }

  // Bound roles come from this request's consumed canonical admission. Local
  // installations still require their own live membership and exact local role.
  if (approval.requiredApproverRole) {
    const organization = await prisma.organization.findUnique({ where: { id: actorContext.tenant.organizationId },
      select: { externalOrgId: true } })
    let role: string | null = null
    if (organization?.externalOrgId) {
      const admitted = await consumeActorHumanAuthority(prisma, actorContext)
      if (admitted.status === 'allowed' && admitted.entitlements.kind === 'uoa') {
        role = admitted.entitlements.organizationRole
      }
    } else if (organization) {
      const member = await prisma.organizationMember.findUnique({ where: { organizationId_userId: {
        organizationId: actorContext.tenant.organizationId, userId: actorContext.actor.actorId,
      } }, select: { role: true, deactivatedAt: true, user: { select: { uoaSub: true } } } })
      if (member?.deactivatedAt === null && member.user.uoaSub === null
        && member.role && actorContext.actor.roles?.includes(member.role)) role = member.role
    }
    if (!role || !(isAdminRole(approval.requiredApproverRole)
      ? isAdminRole(role) : role === approval.requiredApproverRole)) {
      return { error: 'ROLE_REQUIRED' as const, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) }
    }
  }

  // Check expiry. Guard the transition on `status === 'pending'` so a
  // concurrent resolve can't be clobbered, and skip writing if it already
  // moved off pending.
  if (approval.expiresAt < new Date()) {
    const expired = await prisma.approvalRequest.updateMany({
      where: { id: approvalId, status: 'pending' },
      data: { status: 'expired' },
    })
    if (expired.count === 0) {
      const current = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
      return { error: 'ALREADY_RESOLVED' as const, approval: mapApprovalRequest(current) }
    }
    if (PARKED_RUN_APPROVAL_ACTIONS.includes(approval.action)) {
      await terminalizeExpiredToolApproval(prisma, approval.id)
    }
    if (approval.action === APPROVAL_ACTIONS.clientsServiceRun) {
      await prisma.$transaction((tx) => expireClientsServiceApproval(tx, approval))
    }
    if (approval.action === APPROVAL_ACTIONS.clientsRecordApply) {
      await prisma.$transaction((tx) => settleCommsRecordApprovalDeclined(tx, { approvalRequestId: approval.id,
        reason: 'expired' }))
    }
    return {
      error: 'EXPIRED' as const,
      approval: mapApprovalRequest({ ...approval, status: 'expired' }),
    }
  }

  if (resolution === 'approved' && approval.toolName === 'ticket_comment_add'
    && await prisma.ticketCommentPublication.count({ where: { approvalId: approval.id,
      organizationId: actorContext.tenant.organizationId } })) {
    const teamId = selectedTeamIdOf(actorContext.tenant)
    if (!teamId) return { error: 'PUBLICATION_CHANGED' as const, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) }
    try {
      const ownerGrant = approval.runId ? await prepareRunOwnerGrant(prisma, {
        organizationId: approval.organizationId, runId: approval.runId,
      }, humanAuthority) : undefined
      await assertTicketPublicationApprovable(prisma, { approvalId: approval.id,
        organizationId: actorContext.tenant.organizationId, teamId,
        ownerUserId: actorContext.actor.actorId }, ownerGrant)
    } catch { return { error: 'PUBLICATION_CHANGED' as const, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) } }
  }

  let reviewedContext: Prisma.InputJsonObject | undefined
  if (resolution === 'approved' && approval.action === APPROVAL_ACTIONS.clientsBatchSend) {
    const reviewed = await prepareOutreachApprovalReview(prisma, approval.context, actorContext, outreachReview)
    if ('error' in reviewed) return { error: reviewed.error, approval: mapApprovalRequest(withTicketPublicationStatus(approval)) }
    reviewedContext = reviewed.context
  }

  // Atomic claim: only the first resolver of a still-`pending` request wins.
  // A tool gate cannot be resolved until its worker has committed the durable
  // checkpoint and entered `waiting_approval`; otherwise a fast approver could
  // mark it approved between request creation and suspension, with no future
  // effect invocation to resume it.
  const resolutionWhere: Prisma.ApprovalRequestWhereInput = {
    id: approvalId,
    status: 'pending',
  }
  if (PARKED_RUN_APPROVAL_ACTIONS.includes(approval.action)) {
    resolutionWhere.run = { is: { status: 'waiting_approval' } }
  }
  // A second approver racing the same request sees `count === 0` and is told
  // the request is already resolved (re-reading the now-resolved row).
  // A legacy consent must never enter the approved effect queue, where an older replica could claim it.
  const legacyPublication = resolution === 'approved' && approval.action === APPROVAL_ACTIONS.knowledgePagePublish
  const resolutionData: Prisma.ApprovalRequestUpdateManyMutationInput = legacyPublication ? {
    status: 'expired', documentPublicationOutcome: 'review_required', resolvedAt: new Date(), resolverId: actorContext.actor.actorId,
    resolutionNote: 'Request publication again to review the current draft.',
  } : {
    status: resolution,
    ...(reviewedContext ? { context: reviewedContext } : {}),
    effectActorContext: actorContext as Prisma.InputJsonValue,
    effectRetryAt: new Date(),
    resolution,
    resolverId: actorContext.actor.actorId,
    resolvedAt: new Date(),
    resolutionNote: note ?? null,
  }
  const claimResolution = (db: Prisma.TransactionClient) => db.approvalRequest.updateMany({
    where: resolutionWhere, data: resolutionData,
  })
  const publication = resolution === 'approved' && approval.action === APPROVAL_ACTIONS.knowledgePagePublishV2
  const decision = publication ? await prisma.$transaction(async tx => {
    const review = KnowledgePublicationReviewSchema.safeParse(approval.context)
    if (!review.success || !await lockKnowledgePublicationReview(tx, approval.organizationId, review.data)) {
      await expireKnowledgePublicationReviews(tx, { id: approvalId })
      return null
    }
    return claimResolution(tx)
  }) : approval.action === APPROVAL_ACTIONS.ticketCodingDecision
    ? await prisma.$transaction(async tx =>
        await ticketCodingDecisionCurrent(tx, approval, actorContext) ? claimResolution(tx) : null)
    : await claimResolution(prisma)
  if (decision === null && !publication) {
    return { error: 'APPROVER_REQUIRED' as const, approval: mapApprovalRequest(approval) }
  }
  if (decision === null) {
    const current = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
    const error = current.status === 'expired' ? 'DOCUMENT_REVIEW_REQUIRED' : 'ALREADY_RESOLVED'
    return { error, approval: mapApprovalRequest(current) } as const
  }

  if (decision.count === 0) {
    const current = await prisma.approvalRequest.findFirst({
      where: { id: approvalId, organizationId: actorContext.tenant.organizationId },
    })
    if (current && needsDocumentReview(current)) {
      return { error: 'DOCUMENT_REVIEW_REQUIRED' as const, approval: mapApprovalRequest(current) }
    }
    if (current?.status === 'pending' && PARKED_RUN_APPROVAL_ACTIONS.includes(approval.action)) {
      return { error: 'RUN_NOT_WAITING' as const, approval: mapApprovalRequest(current) }
    }
    return {
      error: 'ALREADY_RESOLVED' as const,
      approval: current ? mapApprovalRequest(current) : mapApprovalRequest(withTicketPublicationStatus(approval)),
    }
  }

  let updated = await prisma.approvalRequest.findFirstOrThrow({
    where: { id: approvalId },
  })

  if (legacyPublication) return { error: 'DOCUMENT_REVIEW_REQUIRED' as const, approval: mapApprovalRequest(updated) }

  // The decision row itself is the durable effect intent. Inline delivery
  // preserves immediate feedback; the maintenance sweep owns crash/retry recovery.
  await deliverApprovalEffect(prisma, approvalId, humanAuthority, services)
  updated = await prisma.approvalRequest.findFirstOrThrow({ where: { id: approvalId } })

  const auditAction = resolution === 'approved' ? 'approval.approved' : 'approval.rejected'
  await emitAuditEvent(prisma, {
    actorContext,
    action: auditAction as 'approval.approved' | 'approval.rejected',
    resourceType: 'approval',
    resourceId: approvalId,
    outcome: 'success',
    metadata: { resolution, agentId: approval.agentId, action: approval.action },
  })

  return { approval: mapApprovalRequest(updated) }
}

export const getPendingApprovalCount = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
) => {
  return prisma.approvalRequest.count({
    where: {
      organizationId: actorContext.tenant.organizationId,
      status: 'pending',
      AND: [approvalVisibilityWhere(actorContext)],
    },
  })
}

/**
 * Expire timed-out approvals and close the runs parked behind them.
 *
 * Two properties this sweep must hold on N replicas (audit 1.5):
 *
 * - **Claim and terminalisation share one transaction.** They used to be two
 *   statements, so a kill between them left the run in `waiting_approval` with
 *   the approval already `expired` — and the sweep, selecting `pending` only,
 *   never revisited it.
 * - **Self-healing.** The select also picks up `expired` approvals whose run is
 *   still `waiting_approval`, so rows stranded by the old two-step code (or by
 *   the same shape still used in `resolveApprovalRequest`) are finished on the
 *   next tick. Those rows carry no `pending` claim, so the conditional
 *   `waiting_approval → failed` update inside the terminalisation is what
 *   admits exactly one replica.
 */
/** An `ask` customer service's approval lapsed: its request ends `expired` and is handed over. */
const expireClientsServiceApproval = (
  tx: Prisma.TransactionClient,
  approval: { id: string; agentId: string | null; requesterId: string },
) => settleCommsServiceApprovalDeclined(tx, { approvalRequestId: approval.id, reason: 'expired',
  actor: { actorType: 'agent', actorId: approval.agentId ?? approval.requesterId } })

export const sweepExpiredApprovals = async (prisma: PrismaClient) => {
  const expired = await prisma.approvalRequest.findMany({
    where: {
      OR: [
        { status: 'pending', expiresAt: { lt: new Date() } },
        { status: 'expired', run: { status: 'waiting_approval' } },
      ],
    },
    take: 100,
  })

  const drains: TerminalizedApprovalRun[] = []
  const expiredBatches: typeof expired = []
  for (const approval of expired) {
    const terminalized = await prisma.$transaction(async (tx) => {
      if (approval.status === 'pending') {
        const expiredClaim = await tx.approvalRequest.updateMany({
          where: { id: approval.id, status: 'pending', expiresAt: { lt: new Date() } },
          data: { status: 'expired' },
        })
        if (expiredClaim.count !== 1) return null
        if (approval.action === APPROVAL_ACTIONS.clientsBatchSend) expiredBatches.push(approval)
      }

      if (PARKED_RUN_APPROVAL_ACTIONS.includes(approval.action)) {
        return terminalizeWaitingApprovalRunInTransaction(tx, approval.id, 'expired')
      }
      // A customer service request nobody approved in time is handed to a person.
      if (approval.action === APPROVAL_ACTIONS.clientsServiceRun) await expireClientsServiceApproval(tx, approval)
      // A customer run's stage or next step nobody decided in time ends expired; nothing else changes.
      if (approval.action === APPROVAL_ACTIONS.clientsRecordApply) {
        await settleCommsRecordApprovalDeclined(tx, { approvalRequestId: approval.id, reason: 'expired' })
      }
      // Existing deferred-effect approvals have no suspended run to close.
      // A request from a paired credential has no agent parked on it either —
      // the caller is a program over HTTP, not a run waiting in a channel.
      if (approval.agentId) {
        await tx.agent.updateMany({
          where: { id: approval.agentId, status: 'waiting_approval' },
          data: { status: 'idle' },
        })
      }
      return null
    })
    if (terminalized) drains.push(terminalized)
  }

  // Enqueueing belongs after the commit — a rolled-back claim must not leave a
  // drain job pointing at a run it never closed.
  for (const drain of drains) {
    await drainTerminalizedRun(prisma, drain)
  }
  // A batch whose card this sweep expired unanswered is over; nothing in it goes out.
  for (const approval of expiredBatches) {
    await rejectOutreachBatchForApproval(prisma, approval)
  }

  return expired.length
}
