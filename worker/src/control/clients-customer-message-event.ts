import type { Prisma } from '@prisma/client'
import {
  CLIENTS_AGENT_REPLY_CAPS,
  ClientsCustomerMessagePayloadSchema,
  ClientsResponseModeSchema,
  type ClientsResponseMode,
} from '@nessie/schemas'
import {
  bindCommsRoomAgent,
  commsAgentRoleAuthorized,
  ensureCommsConversationThread,
  pauseCommsConversationForAgent,
} from '@nessie/team-admin'

import type {
  InternalEventFireContext,
  InternalEventFireHooks,
  InternalEventKickoffContext,
  RecheckOutcome,
} from './internal-event-hooks.js'

/*
 * `clients.customer_message`'s fire hooks (docs/plans/2026-09-28-comms/event-triggers.md
 * §7, C§5.3): what a customer's new message re-checks before it wakes the
 * channel's responding agent, the conversation's own thread in the channel's
 * activity room, and what the wake says — W3A's wake, re-homed on the event.
 *
 * - **What decides a wake is structural**: the conversation's owner and pause,
 *   the channel's state, the conversation's routing, the installer's standing
 *   and a count. Never what the message says.
 * - **A person always wins**: an assigned or paused conversation wakes nobody.
 * - **Lost authority stops the trigger**, once, with its alert to the
 *   channel's managers; the conversation is left as it is.
 *
 * Only types come from the hook registry: the registry imports this module
 * when it loads, so nothing here may import the fire or the registry itself.
 */

const HOUR_MS = 60 * 60 * 1000
const PROVIDER_NAMES: Readonly<Record<string, string>> = { facebook: 'Facebook', instagram: 'Instagram', email: 'email' }

export const CLIENTS_AUTHORITY_LOST =
  'The person who chose this agent no longer manages this channel. Choose the agent again to turn it back on.'

/** What a Clients wake is rendered and checked from. */
export type ClientsWakeFacts = {
  mode: ClientsResponseMode
  customerLabel: string
  endpoint: { id: string; label: string; provider: string }
  conversationId: string
}

const skip = (reason: string): RecheckOutcome => ({ kind: 'skip', reason })

/** Whether the conversation is at either automatic-reply limit, counted as the send's claim counts. */
const atReplyLimit = async (tx: Prisma.TransactionClient, conversationId: string, now: Date): Promise<boolean> => {
  const agentReplies = (since: number) => tx.commsMessage.count({
    where: {
      conversationId, kind: 'outbound', authorAgentId: { not: null },
      createdAt: { gt: new Date(now.getTime() - since) },
    },
  })
  const [lastHour, lastDay] = await Promise.all([agentReplies(HOUR_MS), agentReplies(24 * HOUR_MS)])
  return lastHour >= CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour
    || lastDay >= CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay
}

const modeOf = (config: Record<string, unknown>): ClientsResponseMode => {
  const mode = ClientsResponseModeSchema.safeParse(config['mode'])
  return mode.success ? mode.data : 'suggest'
}

const conversationOf = (context: InternalEventFireContext): string | null => {
  const payload = ClientsCustomerMessagePayloadSchema.safeParse(context.fire.payload)
  return payload.success ? payload.data.conversationId : context.fire.subject?.key ?? null
}

/**
 * W3A's conditions, in order: a person owns it, it is paused, the channel is
 * not sending, it waits for routing — each a skip; the installer's lost
 * standing — a pause of the trigger; a reply limit — the conversation paused
 * for `limit` and a skip. At run start (`atRunStart`) it writes nothing, drops
 * the limit (the send's claim counts it), and skips a conversation no longer
 * owed an answer.
 */
const recheck: NonNullable<InternalEventFireHooks['recheck']> = async (tx, context) => {
  const conversationId = conversationOf(context)
  const endpointId = context.fire.scope?.ref ?? null
  if (!conversationId || !endpointId) return skip('no_longer_owed')
  const [endpoint, conversation] = await Promise.all([
    tx.commsEndpoint.findFirst({
      where: { id: endpointId, organizationId: context.trigger.organizationId },
      select: {
        id: true, label: true, provider: true, status: true, metaPageConnection: { select: { status: true } },
      },
    }),
    tx.commsConversation.findFirst({
      where: { id: conversationId, organizationId: context.trigger.organizationId },
      select: { id: true, assignedUserId: true, automationPausedAt: true, state: true },
    }),
  ])
  if (!conversation) return skip('no_longer_owed')
  if (conversation.assignedUserId) return skip('person_owns')
  if (conversation.automationPausedAt) return skip('paused')
  if (endpoint?.status !== 'active' || endpoint.metaPageConnection?.status !== 'active') return skip('channel_not_sending')
  if (conversation.state === 'needs_routing') return skip('needs_routing')
  const authorized = context.trigger.installedByUserId !== null && await commsAgentRoleAuthorized(tx, {
    endpointId: endpoint.id,
    grantedByUserId: context.trigger.installedByUserId,
    organizationId: context.trigger.organizationId,
  })
  if (!authorized) return { kind: 'pause', reason: 'internal_event_authority_lost', message: CLIENTS_AUTHORITY_LOST }
  if (context.atRunStart) {
    const owed = await tx.commsMessage.count({
      where: { conversationId, kind: 'inbound', importedAt: null, repliedAt: null, noReplyNeededAt: null },
    })
    if (owed === 0) return skip('no_longer_owed')
  } else {
    const now = context.fire.now ?? new Date()
    if (await atReplyLimit(tx, conversation.id, now)) {
      await pauseCommsConversationForAgent(tx, {
        organizationId: context.trigger.organizationId,
        conversationId: conversation.id,
        endpointId: endpoint.id,
        agentId: context.trigger.agentId,
        reason: 'limit',
        now,
      })
      return skip('limit_reached')
    }
  }
  const facts: ClientsWakeFacts = {
    mode: modeOf(context.trigger.config),
    customerLabel: context.fire.subject?.label
      ?? `${PROVIDER_NAMES[endpoint.provider] ?? 'Clients'} customer`,
    endpoint: { id: endpoint.id, label: endpoint.label, provider: endpoint.provider },
    conversationId,
  }
  return { kind: 'ok', facts }
}

/** The conversation's thread in the channel's activity room, with the responding agent bound there. */
const subjectThread: NonNullable<InternalEventFireHooks['subjectThread']> = async (tx, context) => {
  const facts = context.facts as ClientsWakeFacts
  const [conversation, endpoint] = await Promise.all([
    tx.commsConversation.findUniqueOrThrow({
      where: { id: facts.conversationId }, select: { id: true, agentThreadId: true },
    }),
    tx.commsEndpoint.findUniqueOrThrow({
      where: { id: facts.endpoint.id },
      select: { id: true, organizationId: true, teamId: true, label: true, roomChannelId: true },
    }),
  ])
  const { threadId, room } = await ensureCommsConversationThread(tx, {
    conversation, endpoint, agentId: context.trigger.agentId, customerLabel: facts.customerLabel,
  })
  await bindCommsRoomAgent(tx, { channelId: room.id, agentId: context.trigger.agentId })
  return { threadId, channel: room }
}

const instructionsOf = (config: Record<string, unknown>): string | null => {
  const instructions = config['instructions']
  if (!instructions || typeof instructions !== 'object' || Array.isArray(instructions)) return null
  const general = (instructions as Record<string, unknown>)['general']
  return typeof general === 'string' && general.trim() ? general.trim() : null
}

/**
 * W3A's wording, from the record — the channel, the conversation, the mode,
 * the channel's standing instructions — never from what the customer wrote:
 * the agent reads that itself, through `clients_read`, quoted and framed.
 */
export const renderClientsWakeKickoff = (context: InternalEventKickoffContext): string => {
  const facts = context.facts as Partial<ClientsWakeFacts>
  const last = context.events[context.events.length - 1]
  const payload = ClientsCustomerMessagePayloadSchema.safeParse(last?.payload)
  const conversationId = facts.conversationId ?? (payload.success ? payload.data.conversationId : context.subject?.key)
  const provider = facts.endpoint?.provider ?? (payload.success ? payload.data.provider : '')
  const channel = facts.endpoint?.label ?? 'a Clients channel'
  const instructions = instructionsOf(context.trigger.config)
  return [
    `A customer wrote to ${channel}${provider ? ` on ${PROVIDER_NAMES[provider] ?? provider}` : ''}.`,
    `Conversation: ${conversationId ?? 'unknown'}`,
    'Read it with clients_read and answer with clients_reply. If every message',
    'has already been answered, do nothing. If you cannot help, or the customer',
    'asks for a person, call clients_handover with a short reason.',
    ...((facts.mode ?? modeOf(context.trigger.config)) === 'suggest'
      ? ['A person approves your reply before it is sent.']
      : []),
    ...(instructions ? ['', 'Instructions from the people who look after this channel:', instructions] : []),
  ].join('\n')
}

export const clientsCustomerMessageFireHooks: InternalEventFireHooks = {
  recheck,
  subjectThread,
  kickoff: renderClientsWakeKickoff,
  runPurpose: ({ facts, subject }) =>
    `Client reply: ${(facts as Partial<ClientsWakeFacts>).customerLabel ?? subject?.label ?? 'a customer'}`,
}
