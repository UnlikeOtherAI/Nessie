import type { Prisma, PrismaClient } from '@prisma/client'
import { CLIENTS_CUSTOMER_MESSAGE_EVENT, type CommsAgentWakeJobPayload } from '@nessie/schemas'
import { lockCommsConversation, type CommsAgentArrival } from '@nessie/team-admin'

import { fireInternalEvent, type InternalEventFireOutcome } from './internal-event-fire.js'

/*
 * A customer's message fires `clients.customer_message`
 * (docs/plans/2026-09-28-comms/event-triggers.md §7). Intake calls it inside
 * the transaction that stored the message, under the endpoint, stream and
 * conversation locks, so the message and its wake commit together or not at
 * all; the channel's responding agent — its one live trigger — wakes in the
 * conversation's thread of the channel's activity room. The customer's words
 * are in neither the payload nor the summary: the agent reads them through
 * `clients_read`, quoted and framed.
 */

const PROVIDER_NAMES: Readonly<Record<string, string>> = { facebook: 'Facebook', instagram: 'Instagram' }

export const fireClientsCustomerMessage = async (
  tx: Prisma.TransactionClient,
  arrival: CommsAgentArrival,
  options: {
    now?: Date
    /** One delivery per key: the message's id for its arrival, else the caller's own (a resume). */
    dedupeKey?: string
  } = {},
): Promise<InternalEventFireOutcome> => {
  const [endpoint, stream] = await Promise.all([
    tx.commsEndpoint.findFirst({
      where: { id: arrival.endpointId, organizationId: arrival.organizationId },
      select: { provider: true },
    }),
    tx.commsStream.findUnique({ where: { id: arrival.streamId }, select: { customerDisplayName: true } }),
  ])
  const provider = endpoint?.provider
  if (provider !== 'facebook' && provider !== 'instagram' && provider !== 'email') return { kind: 'no_trigger' }
  return fireInternalEvent(tx, {
    event: CLIENTS_CUSTOMER_MESSAGE_EVENT.name,
    organizationId: arrival.organizationId,
    scope: { kind: 'comms_endpoint', ref: arrival.endpointId },
    subject: {
      key: arrival.conversationId,
      label: stream?.customerDisplayName ?? `${PROVIDER_NAMES[provider] ?? 'Clients'} customer`,
    },
    dedupeKey: options.dedupeKey ?? arrival.messageId,
    payload: { conversationId: arrival.conversationId, endpointId: arrival.endpointId, provider },
    summary: { conversationId: arrival.conversationId, endpointId: arrival.endpointId, messageId: arrival.messageId },
    ...(options.now ? { now: options.now } : {}),
  })
}

/**
 * `comms.agent.wake`: a person pressed Resume auto replies on a conversation a
 * customer message is still owed in. In a transaction of its own, under the
 * locks intake takes, the newest unanswered customer message fires the event
 * exactly as a new one would. Null when nothing is owed.
 */
export const wakeClientsConversation = (
  prisma: PrismaClient,
  payload: CommsAgentWakeJobPayload,
): Promise<InternalEventFireOutcome | null> => prisma.$transaction(async (tx) => {
  const locked = await lockCommsConversation(tx, payload.conversationId)
  if (!locked) return null
  const [conversation, owed] = await Promise.all([
    tx.commsConversation.findUniqueOrThrow({
      where: { id: payload.conversationId }, select: { organizationId: true, revision: true },
    }),
    tx.commsMessage.findFirst({
      where: {
        conversationId: payload.conversationId, kind: 'inbound',
        importedAt: null, repliedAt: null, noReplyNeededAt: null,
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { id: true, streamId: true },
    }),
  ])
  if (!owed?.streamId) return null
  return fireClientsCustomerMessage(tx, {
    organizationId: conversation.organizationId,
    endpointId: locked.endpointId,
    conversationId: payload.conversationId,
    streamId: owed.streamId,
    messageId: owed.id,
  }, {
    // Not the message's own key: its arrival was already handled — skipped,
    // most likely, because a person held the conversation then. The
    // conversation's revision makes each resume its own fire and a retried
    // job the same one.
    dedupeKey: `resume:${owed.id}:${conversation.revision}`,
  })
})
