import { createHash, randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_AGENT_WAKE_TOPIC,
  CommsAgentWakeJobPayloadSchema,
  WEBSITE_CHAT_CRM_CAPTURE_TOPIC,
  WEBSITE_CHAT_FIXED_LIMITS,
  WebsiteChatCrmCaptureJobPayloadSchema,
} from '@nessie/schemas'

import { resolveContactIdentity } from './comms-contact-identity.js'
import { queueCommsCrmSuggestionReview } from './comms-crm-suggestion-queue.js'

/*
 * A website visitor's message into Clients (docs/plans/2026-10-16-website-chat/
 * api.md → "Intake"), modelled on a Meta customer's (`importCommsMetaEvents`):
 * one transaction, under the endpoint's advisory lock, then the contact
 * identity's, then the stream's, then the conversation row — the order every
 * Clients writer takes. One stream per visitor (`externalStreamId` is the id
 * their browser keeps); every conversation they start is linked to it. Every
 * decision here is structural: who wrote, into which conversation, in which
 * state, how many are open. What a visitor wrote is stored and never read.
 */

/** The topic a web conversation starts with; the Inbox names it by the visitor. */
export const COMMS_WEB_CONVERSATION_TOPIC = 'Website chat'

/** States a visitor can no longer write into: the widget offers a new conversation instead. */
export const COMMS_WEB_CLOSED_STATES = ['resolved', 'closed_inactivity'] as const

export type CommsWebVisitorFacts = {
  visitorId: string
  /** What the pre-chat form gave, already validated against the widget's intake. */
  name?: string | undefined
  /** Lower-cased and trimmed. */
  email?: string | undefined
  /** Present when the widget asked for agreement and the visitor gave it: the sentence and the terms it showed. */
  consent?: { text: string; url: string | null } | undefined
  pageUrl: string
}

export type CommsWebIntakeInput = {
  endpointId: string
  text: string
  now?: Date
} & (
  | {
    kind: 'start'
    visitor: CommsWebVisitorFacts
    /** sha256 hex of the fresh bearer the visitor's browser will hold from now on. */
    tokenHash: string
    clientStartId?: string
  }
  | {
    kind: 'message'
    /** `CommsWebsiteChatVisitor.id`, already authenticated by its token. */
    visitorRowId: string
    conversationId: string
    /** The widget's own id for the message; a repeat answers the message already stored. */
    clientId: string
  }
)

export type CommsWebIntakeRefusal =
  /** The endpoint is gone, disconnected or not a website chat. */
  | 'UNAVAILABLE'
  /** The conversation is not this visitor's. */
  | 'NOT_FOUND'
  | 'CONVERSATION_RESOLVED'
  | 'TOO_MANY_OPEN_CONVERSATIONS'
  /** The client id names a message this visitor stored in another conversation. */
  | 'CLIENT_ID_REUSED'

export type CommsWebIntakeStored = {
  /** `replayed`: the client id was already stored, and nothing was written. */
  outcome: 'stored' | 'replayed'
  organizationId: string
  teamId: string
  endpointId: string
  visitorRowId: string
  visitorId?: string
  streamId: string
  conversationId: string
  messageId: string
}

export type CommsWebIntakeResult = CommsWebIntakeStored | { outcome: 'refused'; code: CommsWebIntakeRefusal }

/** Thrown inside the transaction so a refusal rolls back whatever the intake had already written. */
class Refused extends Error {
  constructor(readonly code: CommsWebIntakeRefusal) {
    super(code)
    this.name = 'CommsWebIntakeRefused'
  }
}

type Tx = Prisma.TransactionClient

type Endpoint = {
  id: string
  organizationId: string
  teamId: string
  externalAccountId: string
  crmIdentityUserId: string | null
}

const lockEndpoint = async (tx: Tx, endpointId: string): Promise<Endpoint> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpointId}))`
  const row = await tx.commsEndpoint.findUnique({
    where: { id: endpointId },
    select: {
      id: true, organizationId: true, teamId: true, externalAccountId: true, provider: true, status: true,
      websiteChat: { select: { crmIdentityUserId: true } },
    },
  })
  if (!row || row.provider !== 'web' || row.status !== 'active' || !row.websiteChat) throw new Refused('UNAVAILABLE')
  return {
    id: row.id, organizationId: row.organizationId, teamId: row.teamId,
    externalAccountId: row.externalAccountId, crmIdentityUserId: row.websiteChat.crmIdentityUserId,
  }
}

type Visitor = { id: string; visitorId: string; name: string | null; email: string | null; crmCapturedAt: Date | null }
const VISITOR_SELECT = { id: true, visitorId: true, name: true, email: true, crmCapturedAt: true } as const

/**
 * A known value is never blanked: a later conversation without the form keeps what the first one gave.
 * A returning start must prove the existing bearer; an unproved id gets a separate identity.
 * Names and consent can be supplied again, but an established email is never replaced.
 * Called under the endpoint's lock, so the read and the write cannot interleave with another start.
 */
const saveVisitor = async (tx: Tx, endpointId: string, input: Extract<CommsWebIntakeInput, { kind: 'start' }>,
  now: Date): Promise<Visitor> => {
  let visitor = input.visitor
  let where = { endpointId_visitorId: { endpointId, visitorId: visitor.visitorId } }
  let known = await tx.commsWebsiteChatVisitor.findUnique({ where, select: { id: true, email: true, tokenHash: true } })
  if (known && known.tokenHash !== input.tokenHash) {
    // Knowing a public visitor id is not proof. Isolate an unproved start; never rotate its bearer.
    visitor = { ...visitor, visitorId: input.tokenHash }
    where = { endpointId_visitorId: { endpointId, visitorId: visitor.visitorId } }
    known = await tx.commsWebsiteChatVisitor.findUnique({ where, select: { id: true, email: true, tokenHash: true } })
    if (known && known.tokenHash !== input.tokenHash) throw new Refused('NOT_FOUND')
  }
  const given = {
    ...(visitor.name ? { name: visitor.name } : {}),
    ...(visitor.email && !known?.email ? { email: visitor.email } : {}),
    ...(visitor.consent
      ? { consentAcceptedAt: now, consentText: visitor.consent.text, consentUrl: visitor.consent.url }
      : {}),
  }
  if (known) {
    if (input.clientStartId && await tx.commsWebsiteChatStart.findUnique({ where: {
      visitorRowId_clientStartId: { visitorRowId: known.id, clientStartId: input.clientStartId },
    } })) return tx.commsWebsiteChatVisitor.findUniqueOrThrow({ where, select: VISITOR_SELECT })
    return tx.commsWebsiteChatVisitor.update({ where, data: given,
      select: VISITOR_SELECT })
  }
  return tx.commsWebsiteChatVisitor.create({
    data: { endpointId, visitorId: visitor.visitorId, tokenHash: input.tokenHash, firstPageUrl: visitor.pageUrl,
      ...given },
    select: VISITOR_SELECT,
  })
}

/** The visitor's identity and stream, the stream locked. The stream's address and name follow the visitor's. */
const openStream = async (tx: Tx, endpoint: Endpoint, visitor: Visitor, now: Date): Promise<string> => {
  const identity = await resolveContactIdentity(tx, endpoint,
    { provider: 'web', visitorId: visitor.visitorId, name: visitor.name }, now)
  const where = { endpointId_externalStreamId: { endpointId: endpoint.id, externalStreamId: visitor.visitorId } }
  const customerAddress = visitor.email ?? `web:${visitor.visitorId}`
  const existing = await tx.commsStream.findUnique({
    where, select: { id: true, identityId: true, customerAddress: true, customerDisplayName: true },
  })
  const stream = existing ?? await tx.commsStream.create({
    data: {
      endpointId: endpoint.id, externalStreamId: visitor.visitorId, customerAddress,
      customerDisplayName: visitor.name, identityId: identity?.id ?? null, subject: null,
    },
    select: { id: true, identityId: true, customerAddress: true, customerDisplayName: true },
  })
  const changes = {
    ...(!stream.identityId && identity ? { identityId: identity.id } : {}),
    ...(stream.customerAddress !== customerAddress ? { customerAddress } : {}),
    ...(visitor.name && stream.customerDisplayName !== visitor.name ? { customerDisplayName: visitor.name } : {}),
  }
  if (Object.keys(changes).length > 0) await tx.commsStream.update({ where: { id: stream.id }, data: changes })
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.id}))`
  return stream.id
}

const lockConversation = async (tx: Tx, conversationId: string): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
}

/**
 * The message, and everything a customer's message does on every channel:
 * Needs reply, the revision and send fence advanced, the event the widget
 * polls (written under the conversation's row lock, so event id order is
 * commit order) and the agent's wake, which the worker decides whether to act
 * on. The CRM suggestion review is queued only where the team has a CRM: a
 * model reads every message it reviews, and anyone can write to a website.
 */
const storeMessage = async (tx: Tx, endpoint: Endpoint, input: {
  conversationId: string; streamId: string; providerMessageId: string; text: string
  authorLabel: string | null; now: Date
}): Promise<string> => {
  const { conversationId } = input
  const message = await tx.commsMessage.create({
    data: {
      conversationId, streamId: input.streamId, providerMessageId: input.providerMessageId,
      kind: 'inbound', body: input.text, authorLabel: input.authorLabel, occurredAt: input.now,
    },
    select: { id: true },
  })
  const crm = await tx.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId: endpoint.organizationId, teamId: endpoint.teamId } },
    select: { id: true },
  })
  if (crm) await queueCommsCrmSuggestionReview(tx, message.id)
  const [oldest, newest, current] = await Promise.all([
    tx.commsMessage.findFirst({
      where: { conversationId, kind: 'inbound', importedAt: null, repliedAt: null, noReplyNeededAt: null },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      select: { occurredAt: true },
    }),
    tx.commsMessage.findFirst({
      where: { conversationId }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { occurredAt: true },
    }),
    tx.commsConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { state: true } }),
  ])
  const updated = await tx.commsConversation.update({
    where: { id: conversationId },
    data: {
      revision: { increment: 1 },
      sendFenceRevision: { increment: 1 },
      latestMessageAt: newest?.occurredAt ?? input.now,
      oldestNeedsReplyAt: oldest?.occurredAt ?? null,
      ...(current.state !== 'needs_routing' ? { state: 'needs_reply', resolutionOutcome: null } : {}),
    },
    select: { revision: true },
  })
  await tx.commsWebsiteChatEvent.create({ data: { conversationId, messageId: message.id, kind: 'message' } })
  await enqueueQueueJob(tx, {
    topic: COMMS_AGENT_WAKE_TOPIC,
    payload: CommsAgentWakeJobPayloadSchema.parse({ conversationId }),
    idempotencyKey: `comms-agent-wake:${conversationId}:${updated.revision}`,
  })
  return message.id
}

const start = async (tx: Tx, input: Extract<CommsWebIntakeInput, { kind: 'start' }>, now: Date) => {
  const endpoint = await lockEndpoint(tx, input.endpointId)
  const visitor = await saveVisitor(tx, endpoint.id, input, now)
  const streamId = await openStream(tx, endpoint, visitor, now)
  const inputDigest = createHash('sha256').update(JSON.stringify({ text: input.text,
    visitor: input.visitor })).digest('hex')
  if (input.clientStartId) {
    const accepted = await tx.commsWebsiteChatStart.findUnique({ where: {
      visitorRowId_clientStartId: { visitorRowId: visitor.id, clientStartId: input.clientStartId },
    } })
    if (accepted) {
      if (accepted.inputDigest !== inputDigest) throw new Refused('CLIENT_ID_REUSED')
      return { outcome: 'replayed' as const, organizationId: endpoint.organizationId, teamId: endpoint.teamId,
        endpointId: endpoint.id, visitorRowId: visitor.id, visitorId: visitor.visitorId, streamId,
        conversationId: accepted.conversationId, messageId: accepted.messageId }
    }
  }
  const open = await tx.commsConversationStream.count({
    where: { streamId, conversation: { state: { notIn: [...COMMS_WEB_CLOSED_STATES] } } },
  })
  if (open >= WEBSITE_CHAT_FIXED_LIMITS.openConversationsPerVisitor) throw new Refused('TOO_MANY_OPEN_CONVERSATIONS')
  const conversation = await tx.commsConversation.create({
    data: {
      organizationId: endpoint.organizationId, topic: COMMS_WEB_CONVERSATION_TOPIC,
      streams: { create: { streamId } },
    },
    select: { id: true },
  })
  await lockConversation(tx, conversation.id)
  const messageId = await storeMessage(tx, endpoint, {
    conversationId: conversation.id, streamId, providerMessageId: randomUUID(), text: input.text,
    authorLabel: visitor.name, now,
  })
  if (input.clientStartId) await tx.commsWebsiteChatStart.create({ data: {
    visitorRowId: visitor.id, clientStartId: input.clientStartId, inputDigest,
    conversationId: conversation.id, messageId,
  } })
  // The visitor becomes a person in the team's CRM once, by the worker, as the widget's CRM identity.
  if (input.visitor.email && endpoint.crmIdentityUserId && !visitor.crmCapturedAt) {
    await enqueueQueueJob(tx, {
      topic: WEBSITE_CHAT_CRM_CAPTURE_TOPIC,
      payload: WebsiteChatCrmCaptureJobPayloadSchema.parse({
        visitorRowId: visitor.id, conversationId: conversation.id,
      }),
      idempotencyKey: `website-chat-crm-capture:${visitor.id}`,
      // A CRM outage is retried, as the CRM suggestion review's is; a refusal is the job's to settle once.
      maxAttempts: 12,
    })
  }
  return {
    outcome: 'stored' as const, organizationId: endpoint.organizationId, teamId: endpoint.teamId,
    endpointId: endpoint.id, visitorRowId: visitor.id, visitorId: visitor.visitorId,
    streamId, conversationId: conversation.id, messageId,
  }
}

const reply = async (tx: Tx, input: Extract<CommsWebIntakeInput, { kind: 'message' }>, now: Date) => {
  const endpoint = await lockEndpoint(tx, input.endpointId)
  const visitor = await tx.commsWebsiteChatVisitor.findFirst({
    where: { id: input.visitorRowId, endpointId: endpoint.id }, select: VISITOR_SELECT,
  })
  if (!visitor) throw new Refused('NOT_FOUND')
  const linked = await tx.commsConversationStream.findFirst({
    where: {
      conversationId: input.conversationId,
      stream: { endpointId: endpoint.id, externalStreamId: visitor.visitorId },
    },
    select: { streamId: true },
  })
  if (!linked) throw new Refused('NOT_FOUND')
  const result = {
    organizationId: endpoint.organizationId, teamId: endpoint.teamId, endpointId: endpoint.id,
    visitorRowId: visitor.id, streamId: linked.streamId, conversationId: input.conversationId,
  }
  // Every inbound row of this stream is written under the endpoint's lock, held here: the answer is settled.
  const stored = await tx.commsMessage.findUnique({
    where: { streamId_providerMessageId: { streamId: linked.streamId, providerMessageId: input.clientId } },
    select: { id: true, conversationId: true },
  })
  if (stored) {
    if (stored.conversationId !== input.conversationId) throw new Refused('CLIENT_ID_REUSED')
    return { ...result, outcome: 'replayed' as const, messageId: stored.id }
  }
  const streamId = await openStream(tx, endpoint, visitor, now)
  await lockConversation(tx, input.conversationId)
  const conversation = await tx.commsConversation.findUniqueOrThrow({
    where: { id: input.conversationId }, select: { state: true },
  })
  if ((COMMS_WEB_CLOSED_STATES as readonly string[]).includes(conversation.state)) {
    throw new Refused('CONVERSATION_RESOLVED')
  }
  const messageId = await storeMessage(tx, endpoint, {
    conversationId: input.conversationId, streamId, providerMessageId: input.clientId, text: input.text,
    authorLabel: visitor.name, now,
  })
  return { ...result, outcome: 'stored' as const, messageId }
}

/**
 * Store one visitor message, starting a conversation (`start`) or adding to
 * one of theirs (`message`). A refusal writes nothing: not the visitor's new
 * token, not a sighting.
 */
export const intakeCommsWebMessage = async (
  prisma: PrismaClient,
  input: CommsWebIntakeInput,
): Promise<CommsWebIntakeResult> => {
  const now = input.now ?? new Date()
  try {
    return await prisma.$transaction((tx) => (input.kind === 'start' ? start(tx, input, now) : reply(tx, input, now)))
  } catch (error) {
    if (error instanceof Refused) return { outcome: 'refused', code: error.code }
    throw error
  }
}
