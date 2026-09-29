import { createMetaGraphClient, readMetaAppConfig, type MetaGraphClient } from '@nessie/comms-meta'
import { CLIENTS_REPLY_TOOL_ID } from '@nessie/runtime'
import {
  CLIENTS_AGENT_REPLY_CAPS,
  CLIENTS_REPLY_PURPOSE,
  CommsConversationStateSchema,
} from '@nessie/schemas'
import {
  COMMS_HANDOVER_REASON_MAX,
  CommsMetaReplyError,
  commsAgentAuthorStillSends,
  commsReplyLimit,
  handOverCommsConversation,
  pauseCommsConversationAutomation,
  sendCommsMetaReply,
} from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { hashJsonValue } from '../tool-util.js'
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
import { clientsReplySendKey, decodeClientsReplyToken } from './clients-reply-token.js'

/*
 * The four Clients tools (docs/plans/2026-09-28-comms/meta-channel-agents.md
 * §4, event-triggers.md §7). What they refuse, they refuse in sentences the
 * model can act on; what decides every refusal is structural — the run's
 * reach, a trigger, a token, a revision, a count — and never what a message
 * says.
 */

const ListSchema = z.object({
  endpointId: z.string().max(100).optional(),
  state: CommsConversationStateSchema.optional(),
  limit: z.number().int().min(1).max(25).optional(),
}).strict()

const ReadSchema = z.object({
  conversationId: z.string().max(100).optional(),
  limit: z.number().int().min(1).max(60).optional(),
}).strict()

const ReplySchema = z.object({
  replyToken: z.string().max(1_000),
  text: z.string().trim().min(1).max(10_000),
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

const isCustomersWake = (context: BuiltinToolRuntimeContext): boolean =>
  context.actorContext.actionContext.purpose === CLIENTS_REPLY_PURPOSE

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
  const args = ListSchema.parse(input)
  const { channels, reach } = await agentClientChannels(context)
  const selected = args.endpointId
    ? channels.filter((channel) => channel.endpointId === args.endpointId)
    : channels
  if (selected.length === 0) throw new Error('That is not a Clients channel within your reach.')
  stampClientsRead(context, selected, reach)
  return {
    outputPreview: await renderClientsList(context, selected, {
      ...(args.state ? { state: args.state } : {}),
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
  const { channels, reach } = await agentClientChannels(context)
  const target = await agentConversation(context, channels, args.conversationId ?? runConversationId(context))
  // Before a byte of the conversation is read: a throw after this point still
  // leaves the run knowing it consumed the channel's team.
  stampClientsRead(context, [target.channel], reach)
  return {
    outputPreview: await renderClientsConversation(context, target, { limit: args.limit ?? 30, now: new Date() }),
  }
}

/**
 * The person who approved this very call, or null: the run's approval, when
 * it is a `clients_reply` approved with exactly these arguments. A send the
 * gate let through unapproved stands on the channel's trigger instead.
 */
const approvedBy = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<string | null> => {
  const approvalId = context.actorContext.approval?.approvalId
  if (!approvalId) return null
  const approval = await context.prisma.approvalRequest.findFirst({
    where: {
      id: approvalId,
      organizationId: context.channel.organizationId,
      status: 'approved',
      toolName: CLIENTS_REPLY_TOOL_ID,
      argsHash: hashJsonValue(args),
    },
    select: { resolverId: true },
  })
  return approval?.resolverId ?? null
}

/** The token still names the conversation as it is now: revision, fence and newest customer message. */
const tokenStillCurrent = async (
  context: BuiltinToolRuntimeContext,
  target: AgentConversation,
  token: NonNullable<ReturnType<typeof decodeClientsReplyToken>>,
): Promise<boolean> => {
  const latest = await context.prisma.commsMessage.findFirst({
    where: { conversationId: target.conversation.id, kind: 'inbound' },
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
  error: CommsMetaReplyError,
): Promise<string> => {
  switch (error.code) {
    case 'CONVERSATION_CHANGED':
      return CLIENTS_CHANGED
    case 'REPLY_WINDOW_CLOSED':
      return 'The reply window has closed. Nothing can be sent until the customer writes again.'
    case 'MESSAGE_TOO_LONG': {
      const limit = commsReplyLimit(target.channel.provider)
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

export const runClientsReplyTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  const args = ReplySchema.parse(input)
  const token = decodeClientsReplyToken(args.replyToken)
  if (!token) throw new Error(CLIENTS_TOKEN_INVALID)
  const { channels } = await agentClientChannels(context)
  const target = await agentConversation(context, channels, token.c)
  if (!target.conversation.streams.some(({ stream }) => stream.id === token.s)) throw new Error(CLIENTS_NOT_FOUND)
  if (!context.toolCallId) throw new Error(CLIENTS_NOT_SENT)
  const idempotencyKey = clientsReplySendKey(context.run.id, context.toolCallId)
  // A replayed call finds its own row and reports it; only a first attempt is
  // held to the conversation as the agent read it.
  const replayed = await context.prisma.commsMessage.findUnique({
    where: { clientRequestId: idempotencyKey }, select: { id: true },
  })
  if (!replayed && !await tokenStillCurrent(context, target, token)) throw new Error(CLIENTS_CHANGED)
  const client = metaClientFor(context)
  if (!client) throw new Error('Facebook and Instagram are not configured on this deployment, so nothing can be sent.')
  const author = { kind: 'agent' as const, agentId: context.agentId, approvedByUserId: await approvedBy(context, input) }
  try {
    const sent = await sendCommsMetaReply(context.prisma, {
      organizationId: context.channel.organizationId,
      conversationId: token.c,
      streamId: token.s,
      idempotencyKey,
      body: args.text,
      expectedRevision: token.r,
      expectedSendFenceRevision: token.f,
      inReplyToMessageId: token.m,
      author,
      // Asked again right before Meta is called: the channel's trigger and its
      // installer for an unapproved send, the approver's grant for an approved one.
      authorize: () => commsAgentAuthorStillSends(context.prisma, {
        endpointId: target.channel.endpointId,
        organizationId: context.channel.organizationId,
        agentId: context.agentId,
        approvedByUserId: author.approvedByUserId,
      }),
      // Every agent-written send is bounded, whatever the role: counted in the claim.
      limits: {
        perHour: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour,
        perDay: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay,
      },
    }, {
      encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
      client,
      // An agent never uses the 7-day window.
      humanAgentTag: false,
    })
    return {
      outputPreview: sent.deliveryState === 'sent'
        ? 'Sent to the customer.'
        : 'The message may or may not have been delivered. Do not send it again.',
    }
  } catch (error) {
    if (!(error instanceof CommsMetaReplyError)) throw error
    if (error.code === 'REPLY_LIMIT_REACHED' && isCustomersWake(context)) {
      await pauseCommsConversationAutomation(context.prisma, {
        organizationId: context.channel.organizationId,
        conversationId: token.c,
        agentId: context.agentId,
        reason: 'limit',
      })
      throw new Error(CLIENTS_PAUSED_AT_LIMIT)
    }
    throw new Error(await refusalSentence(context, target, error))
  }
}

export const runClientsHandoverTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  const args = HandoverSchema.parse(input)
  const { channels } = await agentClientChannels(context)
  const target = await agentConversation(context, channels, args.conversationId ?? runConversationId(context))
  const outcome = await handOverCommsConversation(context.prisma, {
    organizationId: context.channel.organizationId,
    conversationId: target.conversation.id,
    agentId: context.agentId,
    reason: args.reason,
  })
  if (!outcome.handedOver) return { outputPreview: 'A person is already handling this conversation.' }
  return {
    outputPreview: 'Handed to a person. Automatic replies to this conversation are paused, your reason is '
      + 'kept as an internal note, and the people who look after the channel have been told.',
  }
}
