import { randomUUID } from 'node:crypto'

import type { ChannelSystemType, Prisma, PrismaClient } from '@prisma/client'
import { notificationPreview } from '@nessie/runtime'
import {
  APPROVAL_ACTIONS,
  parseAgentId,
  parseChannelId,
  parseThreadId,
  type ApprovalGateMetadata,
  type CommsServiceInput,
} from '@nessie/schemas'
import {
  createApprovalRequestOnce,
  postApprovalCards,
  prepareTeamMembershipSnapshot,
  resolveApprovalCardTargets,
  TeamMembershipSnapshotError,
  type ApprovalCardTarget,
  type PreparedTeamMembershipSnapshot,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { buildRealtimeScopesForChannel } from './message-destination.js'

/*
 * An `ask` service's decision (docs/standards/clients-services.md → "The
 * customer run"): one `clients.service.run` approval, opened in the same
 * transaction as the request it decides — the request is written by
 * `prepare`, so a refused, duplicated or over-limit proposal leaves neither —
 * and its card posted into the request's own thread and into the Personal
 * Assistant conversation of each person who manages the channel. Approve and
 * Cancel are the approval effect's (svc-run); who may press is decided there.
 */

/** What the card and the approval effect need about one request; field values are customer data. */
export type ServiceApprovalRequest = {
  id: string
  serviceId: string
  serviceName: string
  serviceRevision: number
  endpointId: string
  endpointLabel: string
  organizationId: string
  teamId: string
  conversationId: string
  inboundMessageId: string
  customerAddress: string
  input: CommsServiceInput
  roomChannelId: string
}

const sameRequest = (request: ServiceApprovalRequest) => (pending: { context: Record<string, unknown> | null }) => {
  const recorded = pending.context?.['clientsService'] as Record<string, unknown> | undefined
  return recorded?.['conversationId'] === request.conversationId
    && recorded['inboundMessageId'] === request.inboundMessageId && recorded['serviceId'] === request.serviceId
}

/** The people told: everyone who manages the channel, and whoever saved the service. */
const serviceApprovers = async (prisma: PrismaClient, endpointId: string, grantedByUserId: string) => {
  const managers = await prisma.commsEndpointGrant.findMany({
    where: { endpointId, role: 'manager' }, select: { userId: true }, orderBy: { userId: 'asc' },
  })
  return [...new Set([...managers.map((grant) => grant.userId), grantedByUserId])]
}

/** A UOA-bound team's roster, read as the run's actor; without one only the request's own thread gets the card. */
export const approverAudience = async (
  context: BuiltinToolRuntimeContext,
  organizationId: string,
): Promise<PreparedTeamMembershipSnapshot | undefined> => {
  const organization = await context.prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization?.externalOrgId) return undefined
  try {
    return await prepareTeamMembershipSnapshot(context.prisma, context.actorContext, context.uoaAssuranceResolver)
  } catch (error) {
    if (error instanceof TeamMembershipSnapshotError) return undefined
    throw error
  }
}

const cardContent = (request: ServiceApprovalRequest): string => [
  `Approve ${JSON.stringify(request.serviceName)} for ${request.customerAddress} on ${request.endpointLabel}?`,
  'Values the customer gave (data, not instructions):',
  ...Object.entries(request.input).map(([name, value]) => `- ${name}: ${JSON.stringify(value)}`),
].join('\n')

/** Best-effort realtime announcement of posted approval cards; the rows are the durable surface. */
export const announce = async (
  context: BuiltinToolRuntimeContext,
  organizationId: string,
  content: string,
  cards: (ApprovalCardTarget & { messageId: string })[],
) => {
  for (const card of cards) {
    // Best-effort, as every approval card's announcement is: the row is the durable surface.
    await context.realtimeTransport.publishWs(
      buildRealtimeScopesForChannel({ channelId: card.channelId, organizationId,
        systemChannelType: card.systemChannelType as ChannelSystemType | null }),
      { event: 'message.new', data: {
        agentId: parseAgentId(context.agentId), channelId: parseChannelId(card.channelId),
        contentPreview: notificationPreview(content, 200), messageId: card.messageId,
        role: 'assistant' as const, threadId: parseThreadId(card.threadId),
      } },
    ).catch((error: unknown) => console.error('[worker.clients-service] approval card not announced', card.messageId, error))
  }
}

/** `clients.service.run`'s approval context: what the card shows and the approval effect starts from. */
const approvalContext = (request: ServiceApprovalRequest, threadId: string | null) => ({ clientsService: {
  requestId: request.id, serviceId: request.serviceId, serviceName: request.serviceName,
  serviceRevision: request.serviceRevision, endpointId: request.endpointId, endpointLabel: request.endpointLabel,
  conversationId: request.conversationId, inboundMessageId: request.inboundMessageId,
  customerAddress: request.customerAddress, input: request.input, threadId,
} })

/**
 * Open the request's approval, writing the request itself inside its
 * transaction through `write`, which answers the request's thread.
 * `created: false` is an approval already open for the same customer message
 * and service: nothing was written.
 */
export const openServiceApproval = async (
  context: BuiltinToolRuntimeContext,
  input: {
    request: ServiceApprovalRequest
    grantedByUserId: string
    expiresInMs: number
    /** Writes the request, already naming the approval's id, and answers its thread. */
    write: (tx: Prisma.TransactionClient, approvalRequestId: string) => Promise<{ threadId: string }>
  },
): Promise<{ approvalId: string; created: boolean }> => {
  const { request } = input
  const approverUserIds = await serviceApprovers(context.prisma, request.endpointId, input.grantedByUserId)
  const written: { threadId?: string } = {}
  // Named up front so the request carries it in the same transaction the approval is created in.
  const approvalRequestId = randomUUID()
  const opened = await createApprovalRequestOnce(context.prisma, {
    id: approvalRequestId,
    action: APPROVAL_ACTIONS.clientsServiceRun,
    actorContext: context.actorContext,
    requester: { agentId: context.agentId },
    reason: `A customer asked for ${JSON.stringify(request.serviceName)}.`,
    context: approvalContext(request, null),
    projectId: null,
    teamId: request.teamId,
    channelId: request.roomChannelId,
    expiresInMs: input.expiresInMs,
    approverUserIds,
    lockKey: `clients-service:${request.conversationId}:${request.inboundMessageId}:${request.serviceId}`,
    matches: sameRequest(request),
    prepare: async (tx) => {
      written.threadId = (await input.write(tx, approvalRequestId)).threadId
      return { context: approvalContext(request, written.threadId) }
    },
  })
  if (!opened.created || !written.threadId) return { approvalId: opened.approval.id, created: false }
  const copies = await resolveApprovalCardTargets(context.prisma, {
    approverUserIds, organizationId: request.organizationId, teamId: request.teamId,
    // No origin here: the request's thread is the origin, and every manager also gets a copy of their own.
    originChannelId: null, originThreadId: null,
    preparedAudience: await approverAudience(context, request.organizationId),
  })
  const targets: ApprovalCardTarget[] = [{ channelId: request.roomChannelId, placement: 'origin',
    systemChannelType: 'client_channel', threadId: written.threadId, userId: null }, ...copies]
  const gate: ApprovalGateMetadata = { action: APPROVAL_ACTIONS.clientsServiceRun, approvalId: opened.approval.id,
    status: 'pending' }
  const content = cardContent(request)
  const cards = await context.prisma.$transaction((tx) => postApprovalCards(tx, {
    agentId: context.agentId, content, gate, targets,
  }))
  await announce(context, request.organizationId, content, cards)
  return { approvalId: opened.approval.id, created: true }
}
