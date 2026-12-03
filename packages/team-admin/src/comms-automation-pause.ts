import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_ATTENTION_ALERT_TOPIC,
  CommsAttentionAlertJobPayloadSchema,
} from '@nessie/schemas'

/*
 * Automatic replies to one Clients conversation stop, and a person is told
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §4 "Handing over", §6).
 * Three causes pause for an agent: it handed the conversation over (`agent`),
 * it reached a reply limit (`limit`), or the person who set its role no longer
 * manages the channel (`authority`). A person's take-over pauses through the
 * claim and assignment routes instead. Nothing here resumes: only a person
 * pressing Resume auto replies does.
 */

export type CommsAgentPauseReason = 'agent' | 'limit' | 'authority'

/** At most 500 characters, as the column's contract says. */
export const COMMS_HANDOVER_REASON_MAX = 500

type Tx = Prisma.TransactionClient

/**
 * Take the conversation's locks in the order every Clients writer takes them —
 * the endpoint, then the stream, then the conversation row — so a pause cannot
 * deadlock against intake or a send. Null when the conversation has no stream.
 */
export const lockCommsConversation = async (
  tx: Tx,
  conversationId: string,
  streamId?: string,
): Promise<{ endpointId: string; streamId: string } | null> => {
  const link = await tx.commsConversationStream.findFirst({
    where: { conversationId, ...(streamId ? { streamId } : {}) },
    orderBy: { streamId: 'asc' },
    select: { streamId: true, stream: { select: { endpointId: true } } },
  })
  if (!link) return null
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${link.stream.endpointId}))`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${link.streamId}))`
  await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
  return { endpointId: link.stream.endpointId, streamId: link.streamId }
}

/**
 * Pause automatic replies for an agent's reason, in the caller's transaction
 * and under its locks: the pause, its reason and detail, the revision and send
 * fence advanced, `automation_paused` recorded with the agent as its actor
 * (nobody else caused it), and one attention alert queued, keyed by the
 * revision the pause wrote so a retry queues nothing. A cause many
 * conversations share — a website chat's automatic replies for the day — names
 * its own `alertKey`, so the people told hear it once, not once per
 * conversation. Null, with nothing written, when a person already owns the
 * conversation or it is already paused.
 */
export const pauseCommsConversationForAgent = async (
  tx: Tx,
  input: {
    organizationId: string
    conversationId: string
    endpointId: string
    agentId: string
    reason: CommsAgentPauseReason
    detail?: string | null
    now?: Date
    /** The alert's dedupe key, when the cause is wider than this conversation. */
    alertKey?: string
  },
): Promise<{ revision: number } | null> => {
  const paused = await tx.commsConversation.updateMany({
    where: {
      id: input.conversationId,
      organizationId: input.organizationId,
      assignedUserId: null,
      automationPausedAt: null,
    },
    data: {
      automationPausedAt: input.now ?? new Date(),
      automationPausedReason: input.reason,
      automationPausedDetail: input.detail?.slice(0, COMMS_HANDOVER_REASON_MAX) ?? null,
      revision: { increment: 1 },
      sendFenceRevision: { increment: 1 },
    },
  })
  if (paused.count !== 1) return null
  const { revision } = await tx.commsConversation.findUniqueOrThrow({
    where: { id: input.conversationId }, select: { revision: true },
  })
  await tx.commsActivity.create({ data: {
    organizationId: input.organizationId,
    endpointId: input.endpointId,
    conversationId: input.conversationId,
    actorAgentId: input.agentId,
    kind: 'automation_paused',
    detail: { reason: input.reason },
  } })
  const payload = CommsAttentionAlertJobPayloadSchema.parse({
    reason: input.reason === 'agent' ? 'agent_needs_help' : 'auto_replies_paused',
    conversationId: input.conversationId,
    revision,
    agentId: input.agentId,
  })
  await enqueueQueueJob(tx, {
    topic: COMMS_ATTENTION_ALERT_TOPIC,
    payload,
    idempotencyKey: input.alertKey ?? `clients-attention:conversation:${input.conversationId}:${revision}`,
  })
  return { revision }
}

/** The same pause in a transaction of its own, taking the locks first. */
export const pauseCommsConversationAutomation = (
  prisma: PrismaClient,
  input: Omit<Parameters<typeof pauseCommsConversationForAgent>[1], 'endpointId'>,
): Promise<{ revision: number } | null> => prisma.$transaction(async (tx) => {
  const locked = await lockCommsConversation(tx, input.conversationId)
  if (!locked) return null
  return pauseCommsConversationForAgent(tx, { ...input, endpointId: locked.endpointId })
})

export type CommsHandoverOutcome =
  | { handedOver: true; revision: number }
  | { handedOver: false }

/** A customer's wake named a conversation other than its own. */
export class CommsHandoverRefusedError extends Error {
  constructor() {
    super('A customer’s run may hand over only its own conversation.')
  }
}

const handOverInTransaction = (
  prisma: PrismaClient,
  input: { organizationId: string; conversationId: string; agentId: string; reason: string; now?: Date },
): Promise<CommsHandoverOutcome> => prisma.$transaction(async (tx) => {
  const locked = await lockCommsConversation(tx, input.conversationId)
  if (!locked) return { handedOver: false }
  return handOverCommsConversationInTransaction(tx, { ...input, endpointId: locked.endpointId })
})

/**
 * An agent hands a conversation to a person: the pause with its reason as the
 * detail, an internal note authored by the agent carrying the same words, and
 * one `agent_needs_help` alert. The conversation's state is left as it is, so
 * a customer's unanswered message stays owed. The one state change an agent
 * may make to a conversation; refused, writing nothing, when a person already
 * owns it or it is already paused.
 *
 * `onlyConversationId` is a customer's wake's own conversation: any other is
 * refused before a lock is taken or a row read, whatever its caller checked.
 */
export const handOverCommsConversation = (
  prisma: PrismaClient,
  input: { organizationId: string; conversationId: string; agentId: string; reason: string; now?: Date
    onlyConversationId?: string },
): Promise<CommsHandoverOutcome> => {
  if (input.onlyConversationId !== undefined && input.onlyConversationId !== input.conversationId) {
    return Promise.reject(new CommsHandoverRefusedError())
  }
  return handOverInTransaction(prisma, input)
}

/**
 * The same hand-over inside the caller's transaction, which already holds the
 * conversation's locks (`lockCommsConversation`): a customer service request
 * that ends without a result hands its conversation over this way.
 */
export const handOverCommsConversationInTransaction = async (
  tx: Tx,
  input: {
    organizationId: string; conversationId: string; endpointId: string; agentId: string; reason: string; now?: Date
  },
): Promise<CommsHandoverOutcome> => {
  const reason = input.reason.trim().slice(0, COMMS_HANDOVER_REASON_MAX)
  const now = input.now ?? new Date()
  const paused = await pauseCommsConversationForAgent(tx, {
    organizationId: input.organizationId,
    conversationId: input.conversationId,
    endpointId: input.endpointId,
    agentId: input.agentId,
    reason: 'agent',
    detail: reason,
    now,
  })
  if (!paused) return { handedOver: false }
  await tx.commsMessage.create({ data: {
    conversationId: input.conversationId,
    kind: 'note',
    body: reason,
    authorAgentId: input.agentId,
    occurredAt: now,
  } })
  return { handedOver: true, revision: paused.revision }
}
