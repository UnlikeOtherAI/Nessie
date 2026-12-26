import { readClientsRunAuthorityBinding } from '../../control/clients-run-authority-binding.js'
import { createMetaGraphClient, readMetaAppConfig, type MetaGraphClient } from '@nessie/comms-meta'
import {
  SalesStageSchema, CLIENTS_AGENT_REPLY_CAPS,
  EmailAttachmentIdsSchema,
  CLIENTS_REPLY_PURPOSE,
  CommsConversationStateSchema,
  OUTBOX_LIMITS,
} from '@nessie/schemas'
import {
  COMMS_HANDOVER_REASON_MAX,
  prepareCommsAgentEndpointAuthority,
  sendCommsMailboxReply,
  CommsMailboxReplyError,
  CommsMetaReplyError,
  CommsWebReplyError,
  hasOpenCommsQuestion,
  handOverCommsConversation,
  pauseCommsConversationAutomation,
  sendCommsMetaReply,
  sendCommsWebReply,
  type AgentClientChannel,
  sendCommsSmsReply, smsReplyDependencies, resolveCommsSmsRuntime, SmsDomainError,
  smsAgentPrepaidAuthority, signaturePersonName,
} from '@nessie/team-admin'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { loadRunEmailAttachments } from './email-attachments.js'
import { EmailMediaError } from '@nessie/team-admin/email-media'
import { agentEmailMedia, emailMediaRefusal } from './email-body-media.js'
import { fileServiceFor } from '../file-service.js'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import {
  agentClientChannels,
  agentConversation,
  CLIENTS_NOT_FOUND,
  renderClientsConversation,
  renderClientsList,
  runConversationId,
  stampClientsRead,
  type AgentConversation,
} from './clients-conversations.js'
import { clientsReplySendKey, decodeClientsReplyToken } from '@nessie/team-admin'
import { clientsEmailReplyAuthorizer } from './clients-email-reply-authorization.js'
import { clientsReplyLimit, isWebsiteChat, websiteChatStopRefusal } from './clients-web-reply.js'
import { clientsReadRefusal } from '../execute/clients-agent-access.js'
import { coveredScreeningBlock } from '../execute/clients-send-gate.js'
import { hashJsonValue } from '../tool-util.js'

/*
 * The four Clients tools (docs/plans/2026-09-28-comms/meta-channel-agents.md
 * §4). What they refuse, they refuse in sentences the model can act on; what
 * decides every refusal is structural — an access row, a token, a revision, a
 * count — and never what a message says.
 */

const ListSchema = z.object({
  endpointId: z.string().max(100).optional(),
  state: CommsConversationStateSchema.optional(),
  view: z.enum(['all', 'unassigned', 'assigned']).optional(),
  assignee: z.string().uuid().optional(),
  lifecycle: SalesStageSchema.shape.key.optional(),
  onlyUnreplied: z.boolean().optional(),
  search: z.string().trim().min(1).max(200).optional(),
  since: z.string().datetime({ offset: true }).optional(),
  until: z.string().datetime({ offset: true }).optional(),
  cursor: z.string().max(1000).optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict()

const ReadSchema = z.object({
  messageId: z.string().uuid().optional(),
  coveredMessageIds: z.array(z.string().uuid()).min(1).max(200).optional(),
  conversationId: z.string().max(100).optional(),
  limit: z.number().int().min(1).max(60).optional(),
}).strict()

const ReplySchema = z.object({
  attachmentIds: EmailAttachmentIdsSchema.optional(),
  replyToken: z.string().max(32_768),
  text: z.string().trim().min(1).max(OUTBOX_LIMITS.emailBodyCharacters),
}).strict()

const HandoverSchema = z.object({
  conversationId: z.string().max(100).optional(),
  reason: z.string().trim().min(1).max(COMMS_HANDOVER_REASON_MAX),
}).strict()

export const CLIENTS_TOKEN_INVALID = 'That reply token is not one clients_read gave you. Read the conversation '
  + 'again with clients_read and use the replyToken it returns.'
export const CLIENTS_CHANGED = 'The conversation changed since you read it. Read it again, then decide whether '
  + 'your reply still fits.'
export const CLIENTS_PERSON_HANDLING = 'A person is handling this conversation. Do not reply.'
export const CLIENTS_NOT_SENT = 'The message could not be sent. Hand the conversation to a person.'
export const CLIENTS_PAUSED_AT_LIMIT = 'Automatic replies to this conversation are paused. A person has been told.'

/** What a Clients tool answers the model: plain text, wrapped by the dispatcher. */
type ClientsToolResult = { outputPreview: string }

export const isCustomersWake = (context: BuiltinToolRuntimeContext): boolean =>
  context.actorContext.actionContext.purpose === CLIENTS_REPLY_PURPOSE

/**
 * A customer's wake acts on the conversation it serves and no other — every
 * channel kind, website chat included. Refused in the words of a conversation
 * that does not exist, before anything is read; null for any other run.
 */
export const customerWakeOwnConversation = (
  context: BuiltinToolRuntimeContext,
  requested: string | null | undefined,
): string | null => {
  if (!isCustomersWake(context)) return null
  const own = runConversationId(context)
  if (!own || (requested !== undefined && requested !== null && requested !== own)) throw new Error(CLIENTS_NOT_FOUND)
  return own
}

/**
 * Whether this exact call was released by a person: the run continues an
 * approved, consumed `clients_reply` approval whose frozen arguments are these.
 * Only such a call skips the screening recheck in the send's claim.
 */
const humanReleasedReply = async (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => {
  const proof = context.actorContext.approval
  if (!proof?.approvalId || !proof.approvalProof) return false
  return await context.prisma.approvalRequest.findFirst({ where: { id: proof.approvalId,
    continuationToken: proof.approvalProof, organizationId: context.channel.organizationId,
    agentId: context.agentId, toolName: 'clients_reply', status: 'approved', proofConsumedAt: { not: null },
    argsHash: hashJsonValue(input) }, select: { id: true } }) !== null
}

/**
 * The deployment's Graph client. Read from the environment at the call, as
 * the worker's other tools read their rings; a test hands its own in.
 */
const metaClientFor = (context: BuiltinToolRuntimeContext): MetaGraphClient | null => {
  if (context.commsMetaClient !== undefined) return context.commsMetaClient
  const state = readMetaAppConfig(process.env)
  return state.status === 'configured' ? createMetaGraphClient({ config: state.config }) : null
}

export const runClientsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  // Malformed arguments are refused before anything about the run is read.
  const args = ListSchema.parse(input)
  const confined = clientsReadRefusal(context.actorContext)
  if (confined) throw new Error(confined)
  const channels = await agentClientChannels(context, 'read')
  const selected = args.endpointId
    ? channels.filter((channel) => channel.endpointId === args.endpointId)
    : channels
  if (selected.length === 0) throw new Error('That is not a Clients channel you were added to.')
  stampClientsRead(context, selected)
  return {
    outputPreview: await renderClientsList(context, selected, {
      criteria: {
        ...(args.state ? { state: args.state } : {}),
        ...(args.view ? { view: args.view } : {}),
        ...(args.assignee ? { assignee: args.assignee } : {}),
        ...(args.lifecycle ? { lifecycle: args.lifecycle } : {}),
        ...(args.onlyUnreplied ? { onlyUnreplied: 'true' as const } : {}),
        ...(args.search ? { search: args.search } : {}),
        ...(args.since ? { since: new Date(args.since) } : {}),
        ...(args.until ? { until: new Date(args.until) } : {}),
      },
      ...(args.cursor ? { cursor: args.cursor } : {}),
      limit: args.limit ?? 10,
      now: new Date(),
    }),
  }
}

export const runClientsReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  const args = ReadSchema.parse(input)
  // A customer's wake reads the conversation it serves and no other customer's.
  const own = runConversationId(context)
  if (isCustomersWake(context) && args.conversationId && args.conversationId !== own) throw new Error(CLIENTS_NOT_FOUND)
  const channels = await agentClientChannels(context, 'read')
  const target = await agentConversation(context, channels, args.conversationId ?? own,
    { messageId: args.messageId })
  // Before a byte of the conversation is read: a throw after this point still
  // leaves the run knowing it consumed the channel's team.
  stampClientsRead(context, channels.filter((channel) =>
    target.conversation.streams.some(({ stream }) => stream.endpointId === channel.endpointId)))
  return {
    outputPreview: await renderClientsConversation(context, target, { limit: args.limit ?? 30, now: new Date(),
      ...(args.messageId ? { messageId: args.messageId } : {}),
      ...(args.coveredMessageIds ? { coveredMessageIds: args.coveredMessageIds } : {}) }),
  }
}

/**
 * The role's standing, prepared before any lock and checked again by the
 * returned function in the caller's transaction: the row is there, not
 * `read`, unchanged, and whoever set it still manages the channel.
 */
export const prepareRoleAuthority = async (
  context: BuiltinToolRuntimeContext,
  channel: Pick<AgentClientChannel, 'endpointId'>,
): Promise<(tx: Prisma.TransactionClient) => Promise<boolean>> => {
  const teamId = context.actorContext.tenant.teamId ?? context.actorContext.actionContext.teamId
  if (!teamId) return async () => false
  const binding = context.actorContext.actionContext.purpose === CLIENTS_REPLY_PURPOSE
    ? await readClientsRunAuthorityBinding(context.prisma, { runId: context.run.id, agentId: context.agentId,
      organizationId: context.channel.organizationId, threadId: context.run.threadId }) : undefined
  return prepareCommsAgentEndpointAuthority(context.prisma, {
    endpointId: channel.endpointId, agentId: context.agentId,
    organizationId: context.channel.organizationId, teamId, sending: true, expectedBinding: binding,
  }, { humanAuthority: context.humanAuthorityAdmission, assuranceResolver: context.uoaAssuranceResolver })
}

/** The role still stands: the row is there, and whoever set it still manages the channel. */
export const roleStillAuthorized = async (
  context: BuiltinToolRuntimeContext,
  channel: AgentClientChannel,
): Promise<boolean> => (await prepareRoleAuthority(context, channel))(context.prisma)

/** The token still names the conversation as it is now: revision, fence and newest customer message. */
const tokenStillCurrent = async (
  context: BuiltinToolRuntimeContext,
  target: AgentConversation,
  token: NonNullable<ReturnType<typeof decodeClientsReplyToken>>,
): Promise<boolean> => {
  const latest = await context.prisma.commsMessage.findFirst({
    where: { conversationId: target.conversation.id, ...(token.e ? { id: token.m, streamId: token.s } : {}), kind: 'inbound', providerDeletedAt: null,
      ...(target.channel.provider === 'email' && !token.e ? { noReplyNeededAt: null, importedAt: null } : {}) },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { id: true, streamId: true },
  })
  return target.conversation.revision === token.r
    && target.conversation.sendFenceRevision === token.f
    && latest?.id === token.m
    && latest.streamId === token.s
}

const refusalSentence = async (
  context: BuiltinToolRuntimeContext,
  target: AgentConversation,
  error: CommsMetaReplyError | SmsDomainError | CommsMailboxReplyError | CommsWebReplyError,
): Promise<string> => {
  switch (error.code) {
    case 'CONVERSATION_CHANGED':
      return CLIENTS_CHANGED
    case 'REPLY_WINDOW_CLOSED':
      return 'The reply window has closed. Nothing can be sent until the customer writes again.'
    case 'MESSAGE_TOO_LONG': {
      const limit = clientsReplyLimit(target.channel.provider)
      const unit = limit?.unit === 'utf8_bytes' ? 'bytes' : 'characters'
      return `The message is too long for this channel (limit ${limit?.max ?? 'unknown'} ${unit}). Shorten it.`
    }
    case 'DELIVERY_UNKNOWN':
      return 'The message may or may not have been delivered. Do not send it again.'
    case 'SEND_KEY_REUSED':
      return 'That reply was already sent. Read the conversation before writing another.'
    case 'REPLY_LIMIT_REACHED':
      return 'Agents have already sent as many replies to this conversation as they may for now. '
        + 'Hand it to a person.'
    case 'REPLY_UNAVAILABLE': {
      const now = await context.prisma.commsConversation.findUnique({
        where: { id: target.conversation.id },
        select: { assignedUserId: true, automationPausedAt: true },
      })
      return now?.assignedUserId || now?.automationPausedAt ? CLIENTS_PERSON_HANDLING : CLIENTS_NOT_SENT
    }
    default:
      return CLIENTS_NOT_SENT
  }
}

const sentToCustomer = (sent: { deliveryState: string | null }): ClientsToolResult => ({
  outputPreview: sent.deliveryState === 'sent'
    ? 'Sent to the customer.'
    : 'The message may or may not have been delivered. Do not send it again.',
})

export const runClientsReplyTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  const args = ReplySchema.parse(input)
  const token = decodeClientsReplyToken(args.replyToken)
  if (!token) throw new Error(CLIENTS_TOKEN_INVALID)
  // A customer's wake answers its own customer only, whatever token it holds.
  customerWakeOwnConversation(context, token.c)
  const channels = await agentClientChannels(context)
  const target = await agentConversation(context, channels, token.c, { streamId: token.s })
  if (!target.conversation.streams.some(({ stream }) => stream.id === token.s)) throw new Error(CLIENTS_NOT_FOUND)
  if (target.channel.provider === 'apple_business') {
    throw new Error('Prepare the Apple reply with clients_message_prepare using the current customer message ID. A team member sends it from the Outbox.')
  }
  if (!context.toolCallId) throw new Error(CLIENTS_NOT_SENT)
  const idempotencyKey = clientsReplySendKey(context.run.id, context.toolCallId)
  // A replayed call finds its own row and reports it; only a first attempt is
  // held to the conversation as the agent read it.
  const replayed = await context.prisma.commsMessage.findUnique({
    where: { clientRequestId: idempotencyKey }, select: { id: true },
  })
  if (!replayed && !await tokenStillCurrent(context, target, token)) throw new Error(CLIENTS_CHANGED)
  const questionTarget = { conversationId: token.c, agentId: context.agentId, endpointId: target.channel.endpointId }
  if (!replayed && await hasOpenCommsQuestion(context.prisma, questionTarget)) {
    throw new Error('Wait for the colleague to explicitly share the answer on the customer question card.')
  }
  if (args.attachmentIds?.length && target.channel.provider !== 'email') {
    throw new Error('File attachments through this tool require an email channel.')
  }
  const files = await loadRunEmailAttachments(context, args.attachmentIds)
  const media = agentEmailMedia(context, 'send')
  if (target.channel.provider === 'email' && !replayed) await media.prepare(args.text)
  // The send gate let an automatic reply out only for screened, ordinary customer messages; the claim
  // asks again, after the reply row is claimed, unless a person released this exact call. An email reply
  // is always a person's Send or Share answer, so the claim does not ask there.
  const screeningRecheck = target.channel.provider !== 'email' && isCustomersWake(context)
    && !await humanReleasedReply(context, input)
  try {
    const expectedAuthority = context.actorContext.actionContext.purpose === CLIENTS_REPLY_PURPOSE
      ? await readClientsRunAuthorityBinding(context.prisma, { runId: context.run.id, agentId: context.agentId,
        organizationId: context.channel.organizationId, threadId: context.run.threadId }) : undefined
    const replyInput = {
      expectedAuthority,
      files,
      sourceAuthority: { humanAuthority: context.humanAuthorityAdmission,
        assuranceResolver: context.uoaAssuranceResolver },
      organizationId: context.channel.organizationId,
      conversationId: token.c,
      streamId: token.s,
      idempotencyKey,
      body: args.text,
      expectedRevision: token.r,
      expectedSendFenceRevision: token.f,
      inReplyToMessageId: token.m,
      ...(token.e ? { coveredMessageIds: token.e } : {}),
      ...(token.x && token.e ? { replyCoverage: { messageIds: token.e, sources: token.x } } : {}),
      author: { kind: 'agent' as const, agentId: context.agentId },
      authorize: async () => await roleStillAuthorized(context, target.channel)
        && !await hasOpenCommsQuestion(context.prisma, questionTarget)
        && (!screeningRecheck || await coveredScreeningBlock(context.prisma, token.c, idempotencyKey) === null),
      authorizeDraftSend: clientsEmailReplyAuthorizer(context, input, token),
      // Every agent-written send is bounded, whatever the role: counted in the claim.
      limits: {
        perHour: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour,
        perDay: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay,
      },
    }
    // A website chat has no provider to call: the visitor's widget reads the store.
    if (isWebsiteChat(target.channel)) return sentToCustomer(await sendCommsWebReply(context.prisma, replyInput))
    const sms = context.commsSmsRuntime !== undefined ? context.commsSmsRuntime
      : resolveCommsSmsRuntime({ prisma: context.prisma, env: process.env, warn: () => undefined })
    const email = target.channel.provider === 'email'
    const client = target.channel.provider === 'sms' || email ? null : metaClientFor(context)
    if (!email && (target.channel.provider === 'sms' ? !sms : !client)) throw new Error(
      'This messaging provider is not configured on this deployment, so nothing can be sent.')
    const sent = email
      ? await sendCommsMailboxReply(context.prisma, replyInput, {
        emailMediaAuthority: media.mediaAuthority,
        emailDocumentLinks: media.documentLinks,
        signaturePersonName: signaturePersonName(context.prisma, context.actorContext, context.personDisplays),
        encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
        files: fileServiceFor(context.prisma),
        ...(context.commsMailboxSend ? { sendMailbox: context.commsMailboxSend } : {}),
      })
      : target.channel.provider === 'sms'
      ? await sendCommsSmsReply(context.prisma, { ...replyInput,
        prepaid: await smsAgentPrepaidAuthority(context.prisma, { organizationId: context.channel.organizationId,
          endpointId: target.channel.endpointId, agentId: context.agentId, provider: sms!.provider }),
      }, smsReplyDependencies(sms!, replyInput))
      : await sendCommsMetaReply(context.prisma, replyInput, {
      encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
      client: client!,
      // An agent never uses the 7-day window.
      humanAgentTag: false,
    })
    return sentToCustomer(sent)
  } catch (error) {
    if (error instanceof EmailMediaError) emailMediaRefusal(error, 'send')
    if (!(error instanceof CommsMetaReplyError) && !(error instanceof SmsDomainError)
      && !(error instanceof CommsMailboxReplyError) && !(error instanceof CommsWebReplyError)) throw error
    if (error.code === 'REPLY_LIMIT_REACHED' && isCustomersWake(context)) {
      await pauseCommsConversationAutomation(context.prisma, {
        organizationId: context.channel.organizationId,
        conversationId: token.c,
        agentId: context.agentId,
        reason: 'limit',
      })
      throw new Error(CLIENTS_PAUSED_AT_LIMIT)
    }
    const widgetStop = error instanceof CommsWebReplyError ? await websiteChatStopRefusal(context, {
      code: error.code, conversationId: token.c, endpointId: target.channel.endpointId,
      customersWake: isCustomersWake(context),
    }) : null
    if (widgetStop) throw new Error(widgetStop)
    throw new Error(await refusalSentence(context, target, error))
  }
}

export const runClientsHandoverTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  const args = HandoverSchema.parse(input)
  // Before any query: a customer's wake hands over its own conversation and no other.
  const own = customerWakeOwnConversation(context, args.conversationId)
  const channels = await agentClientChannels(context)
  const target = await agentConversation(context, channels, own ?? args.conversationId ?? runConversationId(context))
  const outcome = await handOverCommsConversation(context.prisma, {
    organizationId: context.channel.organizationId,
    conversationId: target.conversation.id,
    agentId: context.agentId,
    reason: args.reason,
    ...(own ? { onlyConversationId: own } : {}),
  })
  if (!outcome.handedOver) return { outputPreview: 'A person is already handling this conversation.' }
  return {
    outputPreview: 'Handed to a person. Automatic replies to this conversation are paused, your reason is '
      + 'kept as an internal note, and the people who look after the channel have been told.',
  }
}
