import type { Prisma, PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'

import { prepareCommsServiceGrantAuthority } from './comms-endpoint-service-records.js'
import { prepareCommsQuestionReplyAuthority, type CommsQuestionReplyReceipt } from './comms-question-reply-authority.js'
import type { CommsSourceAuthorityDeps } from './comms-source-authority.js'

/*
 * Who a customer service acts for (docs/standards/clients-services.md → "The
 * service run"). An `automatic` service runs under the standing grant of the
 * person who saved it (`prepareCommsServiceGrantAuthority`, the writer's own
 * predicate: still the channel's manager, the service at the pinned revision,
 * the channel connected), re-read under the caller's locks at every start and
 * every released reply, exactly as an `auto` reply's role is in
 * `clients-send-gate.ts` rule 1. An `ask` service runs as the person who
 * pressed Approve.
 */

type Tx = Prisma.TransactionClient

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
  } })
  if (!request?.resultNoteId) return null
  const grant = request.approvalRequestId ? null : await prepareCommsServiceGrantAuthority(prisma, {
    organizationId: input.organizationId, serviceId: request.serviceId, revision: request.serviceRevision }, deps)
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
