import { randomUUID } from 'node:crypto'

import type { Prisma } from '@prisma/client'
import { enqueueQueueJob, writeAuditEntry } from '@nessie/db'
import {
  CLIENTS_REPLY_PURPOSE,
  CLIENTS_SERVICE_START_JOB,
  ClientsServiceRequestInputSchema,
  ClientsServiceStartJobSchema,
  CommsServiceFieldsSchema,
  CommsServiceLimitsSchema,
  validateServiceInput,
  type CommsServiceInput,
  type CommsServiceInputIssue,
  type CommsServiceRequestStatus,
} from '@nessie/schemas'
import {
  APPROVAL_EXPIRY_SUSPENDED_RUN_MS,
  TooManyPendingApprovalsError,
  appendCommsServiceActivity,
  commsReplyWindow,
  decodeClientsReplyToken,
  ensureCommsServiceRequestThread,
  lockCommsConversation,
  prepareCommsServiceGrantAuthority,
} from '@nessie/team-admin'
import { z } from 'zod'

import { loadOfferedServices, type OfferedService } from '../../control/clients-service-offer.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { openServiceApproval, type ServiceApprovalRequest } from './clients-service-approval.js'
import { agentClientChannels, agentConversation, channelName, runConversationId, stampClientsRead } from './clients-conversations.js'
import { customerWakeOwnConversation } from './clients-tools.js'
import { renderClientsServices } from './clients-services-render.js'

/*
 * The customer run's two service tools (docs/standards/clients-services.md →
 * "The customer run"). `clients_services` lists what the channel offers;
 * `clients_service_request` only proposes: a service id and values checked
 * against the service's fields, the customer's address copied from the
 * stream. Under the conversation's locks it claims the service's limits,
 * writes the request, its thread and its activity, advances the conversation's
 * revision and send fence as `clients_ask` does, and either queues the service
 * run's start (`automatic`) or opens a manager's approval (`ask`). Nothing here
 * carries the request out, and nothing reads what a message means.
 */

type ClientsToolResult = { outputPreview: string; deliveredToConversation?: boolean }

export const CLIENTS_SERVICE_NOT_THIS_RUN = 'Request a service only on this customer’s Clients reply run, '
  + 'with the replyToken your latest clients_read gave you.'
export const CLIENTS_SERVICE_UNKNOWN = 'This channel offers no service with that id. Call clients_services and '
  + 'use a serviceId it lists.'
export const CLIENTS_SERVICE_CHANGED = 'The conversation or the service changed since you read it. Read the '
  + 'conversation again with clients_read, check clients_services, and decide again.'
export const CLIENTS_SERVICE_PERSON_HANDLING = 'A person is handling this conversation. Do not request a service.'
export const CLIENTS_SERVICE_UNAVAILABLE = 'This service cannot be requested now: the person who set it up no '
  + 'longer manages this channel. Do not propose it again; tell the customer briefly, or hand the conversation to a person.'
export const CLIENTS_SERVICE_CUSTOMER_LIMIT = 'This customer has asked for this service as often as the channel '
  + 'allows today. Do not propose it again: tell them briefly, or hand the conversation to a person.'
export const CLIENTS_SERVICE_CHANNEL_LIMIT = 'This service has been asked for as often as the channel allows this '
  + 'hour. Do not propose it again now: tell the customer briefly, or hand the conversation to a person.'

const ISSUE_WORDS: Readonly<Record<CommsServiceInputIssue['code'], string>> = {
  not_an_object: 'input must be an object of field name to value',
  unknown_field: 'is not a field of this service',
  missing: 'is required',
  invalid_type: 'has the wrong type',
  too_long: 'is longer than the field allows',
  not_an_option: 'is not one of the listed options',
  invalid_date: 'is not a date as YYYY-MM-DD',
  invalid_time: 'is not a time as HH:MM',
  invalid_integer: 'is not a whole number',
  control_characters: 'must be one line of text',
}

const inputRefusal = (issues: readonly CommsServiceInputIssue[]): string => [
  'The values do not fit the service’s fields:',
  ...issues.map((issue) => issue.field === null ? `- ${ISSUE_WORDS[issue.code]}`
    : `- ${JSON.stringify(issue.field)} ${ISSUE_WORDS[issue.code]}`),
  'Ask the customer for what is missing or unclear, then propose again.',
].join('\n')

const INSTRUCTION: Readonly<Record<'automatic' | 'ask' | 'settled', string>> = {
  automatic: 'The service runs now, without you. End this turn quietly and wait: its result usually comes '
    + 'within minutes as a fresh wake of this conversation. Do not reply, ask a colleague or hand over to wait.',
  ask: 'A person decides whether this runs. Read the conversation again with clients_read and send one short '
    + 'reply, in the customer’s language, saying you will come back to them; then end the turn.',
  settled: 'This request has already finished. Read the conversation again with clients_read before deciding '
    + 'anything else.',
}

const stateResult = (requestId: string, state: CommsServiceRequestStatus, repeated: boolean): ClientsToolResult => ({
  deliveredToConversation: true,
  outputPreview: JSON.stringify({
    requestId, state, ...(repeated ? { alreadyRequested: true } : {}),
    instruction: state === 'awaiting_approval' ? INSTRUCTION.ask
      : state === 'proposed' || state === 'running' ? INSTRUCTION.automatic : INSTRUCTION.settled,
  }),
})

const ServicesSchema = z.object({ conversationId: z.string().max(100).optional() }).strict()

export const runClientsServicesTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  const args = ServicesSchema.parse(input)
  // A customer's wake lists the services of its own conversation's channel only.
  const own = customerWakeOwnConversation(context, args.conversationId)
  const target = await agentConversation(context, await agentClientChannels(context),
    own ?? args.conversationId ?? runConversationId(context))
  stampClientsRead(context, [target.channel])
  const services = await loadOfferedServices(context.prisma, {
    endpointId: target.channel.endpointId, anonymous: target.channel.provider === 'web',
  })
  return { outputPreview: renderClientsServices(channelName(target.channel), services) }
}

/** Thrown inside the writing transaction so nothing it wrote, an approval included, survives. */
class RequestNotWritten extends Error {
  constructor(readonly outcome: { refusal: string } | { existing: { id: string; status: CommsServiceRequestStatus } }) {
    super('clients service request not written')
  }
}

const HOUR_MS = 60 * 60 * 1000

type WriteInput = {
  requestId: string
  token: { c: string; s: string; m: string; r: number; f: number }
  service: OfferedService & { limits: Prisma.JsonValue }
  endpoint: { id: string; organizationId: string; teamId: string; label: string; roomChannelId: string | null }
  agentId: string
  customerAddress: string
  customerLabel: string
  input: CommsServiceInput
  status: 'proposed' | 'awaiting_approval'
  /** An `ask` request's approval, created in the same transaction. */
  approvalRequestId?: string
  actor: { requestId: string }
  /** `prepareCommsServiceGrantAuthority` at the pinned revision, checked under the locks. */
  standing: (tx: Prisma.TransactionClient) => Promise<boolean>
}

/**
 * The request, under the conversation's locks: everything is re-checked there,
 * the limits are counted there, and every row lands in one transaction. Throws
 * `RequestNotWritten` for a refusal or a request that already exists.
 */
const writeRequest = async (tx: Prisma.TransactionClient, input: WriteInput): Promise<{ threadId: string }> => {
  const { token, service, endpoint } = input
  const locked = await lockCommsConversation(tx, token.c)
  if (locked?.endpointId !== endpoint.id) throw new RequestNotWritten({ refusal: CLIENTS_SERVICE_CHANGED })
  const existing = await tx.commsServiceRequest.findUnique({ where: { conversationId_inboundMessageId_serviceId: {
    conversationId: token.c, inboundMessageId: token.m, serviceId: service.id } }, select: { id: true, status: true } })
  if (existing) throw new RequestNotWritten({ existing })
  // The saver's grant must still stand at this revision, or nothing is written and nothing starts.
  if (!await input.standing(tx)) throw new RequestNotWritten({ refusal: CLIENTS_SERVICE_UNAVAILABLE })
  const [current, conversation, latest] = await Promise.all([
    tx.commsEndpointService.findFirst({ where: { id: service.id, endpointId: endpoint.id, revision: service.revision,
      pausedAt: null }, select: { id: true } }),
    tx.commsConversation.findFirst({ where: { id: token.c, revision: token.r, sendFenceRevision: token.f },
      select: { assignedUserId: true, automationPausedAt: true } }),
    tx.commsMessage.findFirst({ where: { conversationId: token.c, kind: 'inbound', importedAt: null,
      noReplyNeededAt: null }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { id: true } }),
  ])
  if (!current || !conversation || latest?.id !== token.m) {
    throw new RequestNotWritten({ refusal: CLIENTS_SERVICE_CHANGED })
  }
  if (conversation.assignedUserId || conversation.automationPausedAt) {
    throw new RequestNotWritten({ refusal: CLIENTS_SERVICE_PERSON_HANDLING })
  }
  // The endpoint's lock is held: no other request on this channel is counted or written meanwhile.
  const limits = CommsServiceLimitsSchema.safeParse(service.limits)
  const { perCustomerPerDay, perEndpointPerHour } = limits.success ? limits.data : CommsServiceLimitsSchema.parse({})
  const now = Date.now()
  const [customerDay, channelHour] = await Promise.all([
    tx.commsServiceRequest.count({ where: { serviceId: service.id, customerAddress: input.customerAddress,
      createdAt: { gt: new Date(now - 24 * HOUR_MS) } } }),
    tx.commsServiceRequest.count({ where: { serviceId: service.id, createdAt: { gt: new Date(now - HOUR_MS) } } }),
  ])
  if (customerDay >= perCustomerPerDay) throw new RequestNotWritten({ refusal: CLIENTS_SERVICE_CUSTOMER_LIMIT })
  if (channelHour >= perEndpointPerHour) throw new RequestNotWritten({ refusal: CLIENTS_SERVICE_CHANNEL_LIMIT })

  // The request's one thread, which the approval card and the service run share.
  const { threadId } = await ensureCommsServiceRequestThread(tx, { requestId: input.requestId, endpoint,
    agentId: input.agentId, title: `${service.name} · ${input.customerLabel}` })
  await tx.commsServiceRequest.create({ data: {
    id: input.requestId, organizationId: endpoint.organizationId, teamId: endpoint.teamId, endpointId: endpoint.id,
    serviceId: service.id, serviceRevision: service.revision, conversationId: token.c, inboundMessageId: token.m,
    streamId: token.s, agentId: input.agentId, customerAddress: input.customerAddress, input: input.input,
    status: input.status, approvalRequestId: input.approvalRequestId ?? null,
  } })
  // The token the customer run read is spent, as a colleague question spends it.
  await tx.commsConversation.update({ where: { id: token.c },
    data: { revision: { increment: 1 }, sendFenceRevision: { increment: 1 } } })
  await appendCommsServiceActivity(tx, { id: input.requestId, organizationId: endpoint.organizationId,
    endpointId: endpoint.id, conversationId: token.c, serviceId: service.id, agentId: input.agentId }, input.status)
  if (input.status === 'proposed') {
    await enqueueQueueJob(tx, {
      topic: CLIENTS_SERVICE_START_JOB,
      payload: ClientsServiceStartJobSchema.parse({ requestId: input.requestId, startedBy: 'grant' }),
      idempotencyKey: `clients-service-start:${input.requestId}`,
    })
  }
  return { threadId }
}

/**
 * `clients.service.requested`, after the commit and never fatal, as an
 * approval's own audit entry is: the chain takes the organisation's lock of its
 * own, which must not nest inside the conversation's. Ids and status only.
 */
const auditRequested = async (context: BuiltinToolRuntimeContext, input: WriteInput, roomChannelId: string) => {
  try {
    await writeAuditEntry(context.prisma, {
      organizationId: input.endpoint.organizationId, teamId: input.endpoint.teamId, channelId: roomChannelId,
      actorType: 'agent', actorId: input.agentId, action: 'clients.service.requested',
      resourceType: 'comms_service_request', resourceId: input.requestId, outcome: 'success',
      metadata: { serviceId: input.service.id, endpointId: input.endpoint.id, conversationId: input.token.c,
        status: input.status },
      requestId: input.actor.requestId,
    })
  } catch {
    console.error('[audit] Failed to emit audit event:', 'clients.service.requested', input.requestId)
  }
}

/** The request an already-open approval decides, as it stands now. */
const existingResult = async (
  context: BuiltinToolRuntimeContext,
  token: { c: string; m: string },
  serviceId: string,
): Promise<ClientsToolResult> => {
  const existing = await context.prisma.commsServiceRequest.findUniqueOrThrow({
    where: { conversationId_inboundMessageId_serviceId: {
      conversationId: token.c, inboundMessageId: token.m, serviceId } },
    select: { id: true, status: true },
  })
  return stateResult(existing.id, existing.status, true)
}

/** Thirty minutes, or what is left of a Meta channel's reply window when that is shorter. */
const approvalExpiryMs = (provider: Parameters<typeof commsReplyWindow>[0]['provider'], lastInboundAt: Date): number => {
  const now = new Date()
  const window = commsReplyWindow({ provider, lastInboundAt, author: 'agent', humanAgentTag: false, now })
  const left = window.closesAt ? new Date(window.closesAt).getTime() - now.getTime() : Infinity
  return Math.max(60_000, Math.min(APPROVAL_EXPIRY_SUSPENDED_RUN_MS, left))
}

export const runClientsServiceRequestTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  const args = ClientsServiceRequestInputSchema.parse(input)
  const token = decodeClientsReplyToken(args.replyToken)
  if (!token || context.actorContext.actionContext.purpose !== CLIENTS_REPLY_PURPOSE
    || token.c !== runConversationId(context)) throw new Error(CLIENTS_SERVICE_NOT_THIS_RUN)
  const target = await agentConversation(context, await agentClientChannels(context), token.c)
  stampClientsRead(context, [target.channel])
  const { prisma } = context
  const [service, endpoint, stream, inbound] = await Promise.all([
    prisma.commsEndpointService.findFirst({ where: { id: args.serviceId, endpointId: target.channel.endpointId,
      pausedAt: null }, select: { id: true, name: true, effect: true, identity: true, approval: true, fields: true,
      revision: true, limits: true, grantedByUserId: true } }),
    prisma.commsEndpoint.findUniqueOrThrow({ where: { id: target.channel.endpointId }, select: {
      id: true, organizationId: true, teamId: true, label: true, roomChannelId: true, provider: true } }),
    prisma.commsStream.findFirst({ where: { id: token.s, endpointId: target.channel.endpointId },
      select: { customerAddress: true, customerDisplayName: true } }),
    prisma.commsMessage.findFirst({ where: { id: token.m, conversationId: token.c, streamId: token.s,
      kind: 'inbound', providerDeletedAt: null }, select: { occurredAt: true } }),
  ])
  // A visitor is anonymous: a service keyed on the sender is not on offer on a website chat at all.
  const fields = service ? CommsServiceFieldsSchema.safeParse(service.fields) : null
  if (!service || !fields?.success || (endpoint.provider === 'web' && service.identity !== 'none')) {
    throw new Error(CLIENTS_SERVICE_UNKNOWN)
  }
  // A customer's wake opened its conversation's thread in the channel's room, so the room is there.
  const roomChannelId = endpoint.roomChannelId
  if (!stream || !inbound || !roomChannelId) throw new Error(CLIENTS_SERVICE_CHANGED)
  const checked = validateServiceInput(fields.data, args.input)
  if (!checked.ok) throw new Error(inputRefusal(checked.issues))

  const requestId = randomUUID()
  const status = service.approval === 'ask' ? 'awaiting_approval' as const : 'proposed' as const
  const standing = await prepareCommsServiceGrantAuthority(prisma, { organizationId: endpoint.organizationId,
    serviceId: service.id, revision: service.revision }, { humanAuthority: context.humanAuthorityAdmission,
    assuranceResolver: context.uoaAssuranceResolver })
  const write: WriteInput = {
    requestId, token, service: { ...service, fields: fields.data }, endpoint, agentId: context.agentId,
    customerAddress: stream.customerAddress,
    customerLabel: stream.customerDisplayName ?? stream.customerAddress,
    input: checked.input, status, actor: { requestId: context.actorContext.actionContext.requestId }, standing,
  }
  try {
    if (status === 'proposed') {
      await prisma.$transaction((tx) => writeRequest(tx, write))
      await auditRequested(context, write, roomChannelId)
      return stateResult(requestId, status, false)
    }
    const request: ServiceApprovalRequest = {
      id: requestId, serviceId: service.id, serviceName: service.name, serviceRevision: service.revision,
      endpointId: endpoint.id, endpointLabel: endpoint.label, organizationId: endpoint.organizationId,
      teamId: endpoint.teamId, conversationId: token.c, inboundMessageId: token.m,
      customerAddress: stream.customerAddress, input: checked.input, roomChannelId,
    }
    const opened = await openServiceApproval(context, {
      request, grantedByUserId: service.grantedByUserId,
      expiresInMs: approvalExpiryMs(endpoint.provider, inbound.occurredAt),
      write: (tx, approvalRequestId) => writeRequest(tx, { ...write, approvalRequestId }),
    })
    if (!opened.created) return existingResult(context, token, service.id)
    await auditRequested(context, write, roomChannelId)
    return stateResult(requestId, status, false)
  } catch (error) {
    if (error instanceof TooManyPendingApprovalsError) throw new Error(`${error.message} Hand the conversation to a person.`)
    if (!(error instanceof RequestNotWritten)) throw error
    if ('refusal' in error.outcome) throw new Error(error.outcome.refusal)
    return stateResult(error.outcome.existing.id, error.outcome.existing.status, true)
  }
}
