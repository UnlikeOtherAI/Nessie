import { randomUUID } from 'node:crypto'

import type { Prisma } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  CONVERSATION_TITLE_MAX_CHARS,
  type CommsServiceFailureReason,
  type CommsServiceRequestStatus,
  type CommsServiceResult,
} from '@nessie/schemas'

import { handOverCommsConversationInTransaction, lockCommsConversation } from './comms-automation-pause.js'
import { bindCommsRoomAgent, ensureCommsEndpointRoom, type CommsRoomEndpoint, type CommsEndpointRoom }
  from './comms-endpoint-room.js'

/*
 * A customer service request's thread and its end
 * (docs/standards/clients-services.md → "The service run"). The thread is the
 * request's own, in its channel's agent activity room, found by
 * `metadata.clientsServiceRequestId`: the approval card, the service run and
 * its browser column all live there, and nothing else does. A request ends
 * once — the conditional status update admits exactly one writer — with one
 * `service_request` activity, one audit entry carrying ids and status (never
 * field values), and, when no result goes to the customer, a hand-over through
 * the same writer `clients_handover` uses, so a person picks the conversation up.
 */

type Tx = Prisma.TransactionClient

export const COMMS_SERVICE_OPEN_STATUSES: readonly CommsServiceRequestStatus[] =
  ['proposed', 'awaiting_approval', 'running']

const title = (text: string): string => text.length <= CONVERSATION_TITLE_MAX_CHARS
  ? text : `${text.slice(0, CONVERSATION_TITLE_MAX_CHARS - 1).trimEnd()}…`

/**
 * The request's thread in its channel's room: the one it has, or a new one
 * with the channel's agent, opened by nobody. The caller holds the endpoint's
 * advisory lock (`lockCommsConversation` takes it first).
 */
export const ensureCommsServiceRequestThread = async (
  tx: Tx,
  input: { requestId: string; endpoint: CommsRoomEndpoint; agentId: string; title: string },
): Promise<{ threadId: string; room: CommsEndpointRoom }> => {
  const room = await ensureCommsEndpointRoom(tx, input.endpoint)
  await bindCommsRoomAgent(tx, { channelId: room.id, agentId: input.agentId })
  const existing = await tx.thread.findFirst({ where: { channelId: room.id,
    metadata: { path: ['clientsServiceRequestId'], equals: input.requestId } }, select: { id: true } })
  if (existing) return { threadId: existing.id, room }
  const thread = await tx.thread.create({ data: { agentId: input.agentId, channelId: room.id,
    startedByUserId: null, title: title(input.title), metadata: { clientsServiceRequestId: input.requestId } },
  select: { id: true } })
  return { threadId: thread.id, room }
}

/** One `service_request` activity: ids and status, never field values. */
export const appendCommsServiceActivity = async (
  tx: Tx,
  request: { id: string; organizationId: string; endpointId: string; conversationId: string; serviceId: string
    agentId: string },
  status: CommsServiceRequestStatus,
): Promise<void> => {
  await tx.commsActivity.create({ data: { organizationId: request.organizationId, endpointId: request.endpointId,
    conversationId: request.conversationId, actorAgentId: request.agentId, kind: 'service_request',
    detail: { requestId: request.id, serviceId: request.serviceId, status } } })
}

export type CommsServiceSettleInput = {
  requestId: string
  /** The statuses the request may leave; anything else means another writer already settled it. */
  from: readonly CommsServiceRequestStatus[]
  status: 'done' | 'not_possible' | 'needs_person' | 'failed' | 'expired'
  failureReason?: CommsServiceFailureReason | null
  result?: CommsServiceResult
  resultNoteId?: string
  /** Set when a person must take the conversation over; the note's words, structural only. */
  handoverReason?: string
  /** Who settled it, for the audit entry. */
  actor: { actorType: 'agent' | 'user' | 'system'; actorId: string }
  now?: Date
}

/**
 * Settle a request inside the caller's transaction. Takes the conversation's
 * locks (re-entrant if the caller already holds them) before the conditional
 * update. False, writing nothing, when the request already left `from`.
 */
export const settleCommsServiceRequestInTransaction = async (
  tx: Tx,
  input: CommsServiceSettleInput,
): Promise<boolean> => {
  const pending = await tx.commsServiceRequest.findUnique({ where: { id: input.requestId },
    select: { conversationId: true } })
  if (!pending) return false
  await lockCommsConversation(tx, pending.conversationId)
  const now = input.now ?? new Date()
  const settled = await tx.commsServiceRequest.updateMany({
    where: { id: input.requestId, status: { in: [...input.from] } },
    data: { status: input.status, settledAt: now, failureReason: input.failureReason ?? null,
      ...(input.result ? { result: input.result } : {}),
      ...(input.resultNoteId ? { resultNoteId: input.resultNoteId } : {}) },
  })
  if (settled.count !== 1) return false
  const request = await tx.commsServiceRequest.findUniqueOrThrow({ where: { id: input.requestId },
    include: { service: { select: { name: true } } } })
  await appendCommsServiceActivity(tx, request, input.status)
  await writeAuditEntryInTransaction(tx, {
    organizationId: request.organizationId, teamId: request.teamId,
    actorType: input.actor.actorType, actorId: input.actor.actorId,
    action: 'clients.service.settled', resourceType: 'comms_service_request', resourceId: request.id,
    outcome: 'success', requestId: randomUUID(),
    metadata: { serviceId: request.serviceId, endpointId: request.endpointId, status: input.status,
      ...(input.failureReason ? { failureReason: input.failureReason } : {}) },
  })
  if (input.handoverReason) {
    await handOverCommsConversationInTransaction(tx, { organizationId: request.organizationId,
      conversationId: request.conversationId, endpointId: request.endpointId, agentId: request.agentId,
      reason: input.handoverReason, now })
  }
  return true
}

/** The hand-over note for a request that ended without a result for the customer. */
export const commsServiceHandoverReason = (serviceName: string, reason: CommsServiceFailureReason | 'needs_person'):
  string => {
  const why: Record<CommsServiceFailureReason | 'needs_person', string> = {
    needs_person: 'the service run asked for a person',
    expired: 'nobody approved it in time',
    cancelled: 'a manager cancelled it',
    off_origin: 'the browser left the sites the service may use',
    budget: 'the service run reached its limit of 40 steps or 10 minutes',
    authority: 'the person it would act for can no longer manage this channel',
    revision: 'the service was changed or paused after the customer asked',
    no_result: 'the service run ended without a result',
  }
  return `The customer's request for "${serviceName}" was not completed: ${why[reason]}. A person needs to answer them.`
}

/**
 * Cancel or expiry of an `ask` request's approval: the request ends `expired`
 * and its conversation is handed over with the reason. False when the approval
 * names no request still awaiting it.
 */
export const settleCommsServiceApprovalDeclined = async (
  tx: Tx,
  input: { approvalRequestId: string; reason: 'cancelled' | 'expired'; actor: CommsServiceSettleInput['actor'] },
): Promise<boolean> => {
  const request = await tx.commsServiceRequest.findFirst({ where: { approvalRequestId: input.approvalRequestId,
    status: 'awaiting_approval' }, include: { service: { select: { name: true } } } })
  if (!request) return false
  return settleCommsServiceRequestInTransaction(tx, { requestId: request.id, from: ['awaiting_approval'],
    status: 'expired', failureReason: input.reason, actor: input.actor,
    handoverReason: commsServiceHandoverReason(request.service.name, input.reason) })
}
