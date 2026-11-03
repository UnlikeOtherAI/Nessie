import type { Prisma, PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE, isAdminRole } from '@nessie/schemas'

import { commsAgentRoleAuthorized } from './comms-channel-responder.js'
import { prepareCommsQuestionReplyAuthority, type CommsQuestionReplyReceipt } from './comms-question-reply-authority.js'
import { CommsSourceAuthorityError, prepareCommsSourceAuthority, type CommsSourceAuthorityDeps } from './comms-source-authority.js'

/*
 * Who a customer service acts for (docs/standards/clients-services.md → "The
 * service run"). An `automatic` service runs under the standing grant of the
 * person who saved it, and that grant holds only while they still manage the
 * channel — a `manager` grant on it, or the organisation's owner/admin role —
 * re-read under the caller's locks at every start and every released reply,
 * exactly as an `auto` reply's role is in `clients-send-gate.ts` rule 1. An
 * `ask` service runs as the manager who pressed Approve.
 */

type Tx = Prisma.TransactionClient
const deny = async (): Promise<boolean> => false

export type CommsServiceGrantSubject = {
  id: string
  organizationId: string
  teamId: string
  endpointId: string
  grantedByUserId: string
  authorizationOrigin: Prisma.JsonValue | null
}

/**
 * Prepare the service grantor's saved authority outside the caller's
 * transaction (the UOA read is remote), then consume it under its locks.
 * Denied resolves to a check that always answers false; unavailable throws
 * `CommsSourceAuthorityError('unavailable')`, so a queued start retries.
 */
export const prepareCommsServiceGrantAuthority = async (
  prisma: PrismaClient,
  service: CommsServiceGrantSubject,
  deps: CommsSourceAuthorityDeps = {},
): Promise<(tx: Tx) => Promise<boolean>> => {
  const scope = { organizationId: service.organizationId, teamId: service.teamId, userId: service.grantedByUserId }
  let consume: Awaited<ReturnType<typeof prepareCommsSourceAuthority>>
  try {
    consume = await prepareCommsSourceAuthority(prisma, scope, service.authorizationOrigin, deps)
  } catch (error) {
    if (error instanceof CommsSourceAuthorityError && error.status === 'denied') return deny
    throw error
  }
  return async (tx) => {
    const current = await tx.commsEndpointService.findFirst({ where: { id: service.id,
      organizationId: service.organizationId, teamId: service.teamId, endpointId: service.endpointId,
      grantedByUserId: service.grantedByUserId }, select: { authorizationOrigin: true } })
    if (!current) return false
    let decision
    try {
      decision = (await consume(tx, current.authorizationOrigin)).decision
    } catch (error) {
      if (error instanceof CommsSourceAuthorityError && error.status === 'denied') return false
      throw error
    }
    const grant = await tx.commsEndpointGrant.findUnique({ where: { endpointId_userId: {
      endpointId: service.endpointId, userId: service.grantedByUserId } }, select: { role: true } })
    if (decision.entitlements.kind === 'uoa') {
      return decision.entitlements.teamIds.includes(service.teamId)
        && (grant?.role === 'manager' || isAdminRole(decision.entitlements.organizationRole))
    }
    if (await commsAgentRoleAuthorized(tx, { endpointId: service.endpointId,
      grantedByUserId: service.grantedByUserId, organizationId: service.organizationId })) return true
    const member = await tx.organizationMember.findFirst({ where: { organizationId: service.organizationId,
      userId: service.grantedByUserId, deactivatedAt: null }, select: { role: true } })
    return isAdminRole(member?.role)
  }
}

/** Whether the manager who pressed Approve on a request's card still stands behind it. */
export const commsServiceApprovalStands = async (
  tx: Tx,
  input: { organizationId: string; approvalRequestId: string; approverUserId?: string },
): Promise<string | null> => {
  const approval = await tx.approvalRequest.findFirst({ where: { id: input.approvalRequestId,
    organizationId: input.organizationId, status: 'approved', resolverId: { not: null } },
  select: { resolverId: true } })
  const approver = approval?.resolverId ?? null
  if (!approver || (input.approverUserId && input.approverUserId !== approver)) return null
  const member = await tx.organizationMember.count({ where: { organizationId: input.organizationId,
    userId: approver, deactivatedAt: null } })
  return member > 0 ? approver : null
}

/**
 * A service result's reply needs no second Send (the plan's Decision 1): the
 * standing grant, or the Approve press, is the human release for that exact
 * result. Null when this run is not the fresh customer wake a settled result
 * queued — the first run of the kickoff the wake stamped on the request — so
 * every other reply keeps its ordinary approval. The returned check re-reads,
 * under the send's locks, that the result, the service revision, the person
 * behind it and the conversation's automation are all still as they were.
 */
export const prepareCommsServiceReplyAuthority = async (
  prisma: PrismaClient,
  input: { organizationId: string; agentId: string; runId: string; purpose?: string | null
    conversationId?: string; receipt: CommsQuestionReplyReceipt },
  deps: CommsSourceAuthorityDeps = {},
): Promise<((tx: Tx) => Promise<boolean>) | null> => {
  const token = input.receipt
  if (input.purpose !== CLIENTS_REPLY_PURPOSE || input.conversationId !== token.c || token.e) return null
  const run = await prisma.run.findFirst({ where: { id: input.runId, agentId: input.agentId,
    continuationOfRunId: null }, select: { triggerMessageId: true } })
  if (!run?.triggerMessageId) return null
  const request = await prisma.commsServiceRequest.findFirst({ where: {
    replyKickoffMessageId: run.triggerMessageId, agentId: input.agentId, conversationId: token.c,
    organizationId: input.organizationId, status: { in: ['done', 'not_possible'] }, resultNoteId: { not: null },
  }, include: { service: true } })
  if (!request?.resultNoteId) return null
  const grant = request.approvalRequestId ? null
    : await prepareCommsServiceGrantAuthority(prisma, request.service, deps)
  const triggerMessageId = run.triggerMessageId
  return async (tx) => {
    const [current, boundRun, service, conversation] = await Promise.all([
      tx.commsServiceRequest.findFirst({ where: { id: request.id, replyKickoffMessageId: triggerMessageId,
        resultNoteId: request.resultNoteId, status: request.status } }),
      tx.run.findFirst({ where: { agentId: input.agentId, triggerMessageId, continuationOfRunId: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }),
      tx.commsEndpointService.findFirst({ where: { id: request.serviceId, revision: request.serviceRevision,
        pausedAt: null }, select: { id: true } }),
      tx.commsConversation.findFirst({ where: { id: token.c, organizationId: input.organizationId,
        assignedUserId: null, automationPausedAt: null }, select: { id: true } }),
    ])
    if (!current || boundRun?.id !== input.runId || !service || !conversation) return false
    if (request.approvalRequestId) {
      return await commsServiceApprovalStands(tx, { organizationId: input.organizationId,
        approvalRequestId: request.approvalRequestId }) !== null
    }
    return grant !== null && grant(tx)
  }
}

/**
 * The human release a fresh customer wake may carry instead of a person's
 * Send: a colleague's shared answer, or a settled service result. Null when
 * the run carries neither.
 */
export const prepareCommsReleasedReplyAuthority = async (
  prisma: PrismaClient,
  input: Parameters<typeof prepareCommsServiceReplyAuthority>[1],
  deps: CommsSourceAuthorityDeps = {},
): Promise<((tx: Tx) => Promise<boolean>) | null> =>
  await prepareCommsQuestionReplyAuthority(prisma, input, deps)
    ?? prepareCommsServiceReplyAuthority(prisma, input, deps)
