import { Prisma } from '@prisma/client'
import {
  EmailRecipientSchema,
  OUTBOX_LIMITS,
  type OutboxChannel,
  type OutboxPreparedMessage,
  type OutboxRevision,
} from '@nessie/schemas'

import { smsStartAddress } from '../comms-sms-start.js'
import { OutboxError, type OutboxDb } from './errors.js'
import { outboxMessageFor } from './message.js'

/**
 * What an agent adds to the Outbox (docs/standards/clients-outbox.md →
 * "Agent tools"). Nothing here sends: each message waits for a person. The
 * request is the agent's own, in its team; a message to an address the
 * request already holds is not added twice.
 */

type Tx = Prisma.TransactionClient

export type OutboxAgentScope = { organizationId: string; teamId: string; agentId: string }

export type OutboxPrepareInput = OutboxAgentScope & {
  endpointId: string
  channel: OutboxChannel
  request: { id: string } | { title: string }
  /** The live person whose turn this is; null on a run nobody is live in. */
  requestedByUserId: string | null
  threadId: string | null
  runId: string | null
  messages: readonly OutboxPreparedMessage[]
  now: Date
}

export type OutboxPrepareResult = {
  request: { id: string; title: string; threadId: string | null; cardMessageId: string | null; created: boolean }
  created: Array<{ id: string; address: string }>
  /** Already in the request, or twice in this call. */
  duplicates: string[]
  /** Not added, and why, in words the agent can act on. */
  refused: Array<{ address: string; reason: string }>
}

/** The address as it is sent to and compared: E.164 for a text, lowercased for an email. */
export const outboxAddress = (channel: OutboxChannel, raw: string): string | null => {
  if (channel === 'sms') return smsStartAddress(raw)
  const parsed = EmailRecipientSchema.safeParse(raw.trim().toLowerCase())
  return parsed.success ? parsed.data : null
}

const requestFor = async (tx: Tx, input: OutboxPrepareInput) => {
  const select = { id: true, title: true, threadId: true, cardMessageId: true } as const
  if ('id' in input.request) {
    const found = await tx.outboxRequest.findFirst({ where: { id: input.request.id,
      organizationId: input.organizationId, teamId: input.teamId, agentId: input.agentId }, select })
    if (!found) throw new OutboxError('OUTBOX_REQUEST_NOT_FOUND', 'No request of yours has that id')
    return { ...found, created: false }
  }
  const title = input.request.title.trim().slice(0, OUTBOX_LIMITS.titleCharacters)
  // One request per run and title: a second call in the same turn adds to it.
  const existing = input.runId ? await tx.outboxRequest.findFirst({ where: { createdInRunId: input.runId, title,
    organizationId: input.organizationId, teamId: input.teamId, agentId: input.agentId }, select }) : null
  if (existing) return { ...existing, created: false }
  const created = await tx.outboxRequest.create({ data: { agentId: input.agentId, createdInRunId: input.runId,
    organizationId: input.organizationId, requestedByUserId: input.requestedByUserId, teamId: input.teamId,
    threadId: input.threadId, title }, select })
  return { ...created, created: true }
}

/** A finding may point only at evidence the same message carries. */
const unknownEvidence = (message: OutboxPreparedMessage): string | null => {
  const ids = new Set((message.evidence ?? []).map((entry) => entry.id))
  const missing = (message.findings ?? []).find((finding) => finding.evidenceId && !ids.has(finding.evidenceId))
  return missing?.evidenceId ?? null
}

const suggestedTime = (value: string | undefined, now: Date): Date | null | 'past' | 'far' => {
  if (!value) return null
  const at = new Date(value)
  if (at.getTime() <= now.getTime()) return 'past'
  if (at.getTime() - now.getTime() > OUTBOX_LIMITS.scheduleAheadMs) return 'far'
  return at
}

export const prepareOutboxItems = async (tx: Tx, input: OutboxPrepareInput): Promise<OutboxPrepareResult> => {
  const request = await requestFor(tx, input)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM outbox_requests WHERE id = ${request.id}::uuid FOR UPDATE`)
  const held = await tx.outboxItem.findMany({ where: { requestId: request.id }, select: { recipientAddress: true } })
  const seen = new Set(held.map((row) => row.recipientAddress))
  const duplicates: string[] = []
  const refused: OutboxPrepareResult['refused'] = []
  const rows: Prisma.OutboxItemCreateManyInput[] = []
  for (const message of input.messages) {
    const address = outboxAddress(input.channel, message.to.address)
    if (!address) {
      refused.push({ address: message.to.address, reason: input.channel === 'sms'
        ? 'not a mobile number in international form, like +447700900123' : 'not an email address' })
      continue
    }
    if (seen.has(address)) {
      duplicates.push(address)
      continue
    }
    const evidence = unknownEvidence(message)
    if (evidence) {
      refused.push({ address, reason: `a finding points at evidence "${evidence}", which the message does not carry` })
      continue
    }
    const sendAt = suggestedTime(message.sendAt, input.now)
    if (sendAt === 'past' || sendAt === 'far') {
      refused.push({ address, reason: sendAt === 'past' ? 'sendAt has passed'
        : 'sendAt is more than 90 days away' })
      continue
    }
    let words
    try {
      words = outboxMessageFor(input.channel, { body: message.body, subject: message.subject })
    } catch (error) {
      if (!(error instanceof OutboxError)) throw error
      refused.push({ address, reason: error.message })
      continue
    }
    seen.add(address)
    rows.push({
      agentBody: words.body, agentSubject: words.subject, body: words.body, channel: input.channel,
      endpointId: input.endpointId, evidence: (message.evidence ?? []) as Prisma.InputJsonValue,
      findings: (message.findings ?? []) as Prisma.InputJsonValue, organizationId: input.organizationId,
      preparedInRunId: input.runId, reason: message.reason, recipientAddress: address,
      recipientBusiness: message.to.business ?? null, recipientName: message.to.name,
      recipientRole: message.to.role ?? null, requestId: request.id, subject: words.subject,
      suggestedSendAt: sendAt, teamId: input.teamId,
    })
  }
  if (held.length + rows.length > OUTBOX_LIMITS.itemsPerRequest) {
    throw new OutboxError('OUTBOX_REQUEST_FULL', `A request holds at most ${OUTBOX_LIMITS.itemsPerRequest} messages`,
      { max: OUTBOX_LIMITS.itemsPerRequest })
  }
  if (rows.length > 0) await tx.outboxItem.createMany({ data: rows })
  const created = rows.length === 0 ? [] : await tx.outboxItem.findMany({
    where: { requestId: request.id, recipientAddress: { in: rows.map((row) => row.recipientAddress) } },
    select: { id: true, recipientAddress: true }, orderBy: { createdAt: 'asc' },
  })
  return { created: created.map((row) => ({ address: row.recipientAddress, id: row.id })), duplicates, refused,
    request: { cardMessageId: request.cardMessageId, created: request.created, id: request.id,
      threadId: request.threadId, title: request.title } }
}

/**
 * The agent's rewrite of messages a person sent back with a note: each goes
 * back to To review marked rewritten, with the note still beside it, so the
 * change is checked rather than trusted. Only the agent's own, and only while
 * it is with the agent.
 */
export const reviseOutboxItems = async (
  tx: Tx, scope: OutboxAgentScope, revisions: readonly OutboxRevision[], now: Date,
): Promise<{ revised: string[]; refused: Array<{ itemId: string; reason: string }> }> => {
  const revised: string[] = []
  const refused: Array<{ itemId: string; reason: string }> = []
  for (const revision of revisions) {
    const row = await tx.outboxItem.findFirst({ where: { id: revision.itemId, organizationId: scope.organizationId,
      teamId: scope.teamId, request: { agentId: scope.agentId } }, select: { channel: true, status: true } })
    if (!row) {
      refused.push({ itemId: revision.itemId, reason: 'no message of yours has that id' })
      continue
    }
    if (row.status !== 'with_agent') {
      refused.push({ itemId: revision.itemId, reason: 'it is not waiting for a rewrite; a person already answered it' })
      continue
    }
    let words
    try {
      words = outboxMessageFor(row.channel === 'sms' ? 'sms' : 'email', revision)
    } catch (error) {
      if (!(error instanceof OutboxError)) throw error
      refused.push({ itemId: revision.itemId, reason: error.message })
      continue
    }
    const moved = await tx.outboxItem.updateMany({ where: { id: revision.itemId, status: 'with_agent' }, data: {
      agentBody: words.body, agentSubject: words.subject, body: words.body, failedAt: null, failureCode: null,
      ...(revision.reason ? { reason: revision.reason } : {}), revision: { increment: 1 }, rewrittenAt: now,
      status: 'to_review', subject: words.subject,
    } })
    if (moved.count === 1) revised.push(revision.itemId)
    else refused.push({ itemId: revision.itemId, reason: 'a person answered it meanwhile' })
  }
  return { refused, revised }
}

/** The messages a person sent back to this agent, with the note and the words as they stand. */
export const readAgentOutbox = async (
  db: OutboxDb, scope: OutboxAgentScope, filter: { requestId?: string },
) => db.outboxItem.findMany({
  where: { organizationId: scope.organizationId, teamId: scope.teamId, status: 'with_agent',
    request: { agentId: scope.agentId }, ...(filter.requestId ? { requestId: filter.requestId } : {}) },
  orderBy: { sentBackAt: 'asc' },
  take: OUTBOX_LIMITS.itemsPerPrepare * 4,
  select: { body: true, channel: true, id: true, reason: true, recipientAddress: true, recipientBusiness: true,
    recipientName: true, request: { select: { id: true, title: true } }, sentBackNote: true, subject: true },
})
