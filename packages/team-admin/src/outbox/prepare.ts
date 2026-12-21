import { OutboxChannelSchema } from '@nessie/schemas'
import { appleCustomerId } from '../apple-business-provider.js'
import { createHash, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import {
  EmailRecipientSchema,
  OUTBOX_LIMITS,
  type OutboxChannel,
  type OutboxPreparedMessage,
  type OutboxRevision,
} from '@nessie/schemas'

import { newsletterSkippedEmails } from '../newsletter-suppression.js'
import { smsStartAddress } from '../comms-sms-start.js'
import { OutboxError } from './errors.js'
import { prepareOutboxReplyBinding } from './followup-transport.js'
import { outboxMessageFor } from './message.js'
import { outboxRevisionChannel, resolveAgentDraftFrom, usePrivateOutboxSender, type DraftFromSelection } from './private-email-senders.js'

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
  privateFrom?: DraftFromSelection
  firstContactOnly?: boolean
  /** Derived batch positions preserve old receipt digests but never authorize a second send. */
  implicitIntentIds?: ReadonlySet<string>
  request: { id: string } | { title: string; planningToken?: string; allowLegacyReplay?: boolean }
  idempotencyKey?: string
  recheck?: (tx: Tx) => Promise<boolean>
  readableEndpointIds?: readonly string[]
  /** The live person whose turn this is; null on a run nobody is live in. */
  requestedByUserId: string | null
  threadId: string | null
  runId: string | null
  messages: readonly OutboxPreparedMessage[]
  now: Date
}

export type OutboxPrepareResult = {
  replayed?: true
  request: { id: string; title: string; threadId: string | null; cardMessageId: string | null; created: boolean }
  created: Array<{ id: string; address: string }>
  replaced: string[]
  /** Already in scope, or twice in this call. */
  duplicates: string[]
  /** Not added, and why, in words the agent can act on. */
  refused: Array<{ address: string; reason: string }>
}

/** The address as it is sent to and compared: E.164 for a text, lowercased for an email. */
export const outboxAddress = (channel: OutboxChannel, raw: string): string | null => {
  if (channel === 'apple_business') return appleCustomerId.safeParse(raw).success ? raw : null
  if (channel === 'sms') return smsStartAddress(raw)
  const parsed = EmailRecipientSchema.safeParse(raw.trim().toLowerCase())
  return parsed.success ? parsed.data : null
}

function primaryRecipient(channel: string, row: { emailTo: string | null; recipientAddress: string }) {
  if (channel === 'apple_business') return row.recipientAddress
  return (row.emailTo ?? row.recipientAddress).split(/[,;]/)[0]?.trim().toLowerCase()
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
  const planningToken = input.request.planningToken ?? null
  if (input.runId) {
    const identity = JSON.stringify([input.runId, planningToken, planningToken ? null : title])
    await tx.$queryRaw(Prisma.sql`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${identity}, 0))`)
  }
  const existing = input.runId ? await tx.outboxRequest.findFirst({ where: { createdInRunId: input.runId,
    planningToken, ...(planningToken ? {} : { title }), organizationId: input.organizationId,
    teamId: input.teamId, agentId: input.agentId }, select }) : null
  if (!existing && input.runId && planningToken && input.request.allowLegacyReplay) {
    const old = await tx.outboxRequest.findFirst({ where: { createdInRunId: input.runId, title,
      organizationId: input.organizationId, teamId: input.teamId, agentId: input.agentId,
        planningToken: null }, select })
    if (old) return { ...old, created: false }
  }
  if (existing) return { ...existing, created: false }
  const created = await tx.outboxRequest.create({ data: { agentId: input.agentId,
    createdInRunId: input.runId, planningToken,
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

const digestOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value,
  (_, part: unknown) => part && typeof part === 'object' && !Array.isArray(part)
    ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => a.localeCompare(b))) : part)).digest('hex')

/** Bind a retry key to the caller and full batch, including changes to its item set. */
const bindMutation = async (tx: Tx, scope: OutboxAgentScope, key: string, operation: string, digest: string) => {
  // ON CONFLICT waits for a concurrent first user of the same key.
  await tx.$executeRaw(Prisma.sql`INSERT INTO outbox_agent_mutations(team_id, agent_id, key, operation, digest)
    VALUES (${scope.teamId}::uuid, ${scope.agentId}::uuid, ${key}, ${operation}, ${digest}) ON CONFLICT DO NOTHING`)
  const [bound] = await tx.$queryRaw<Array<{ digest: string; operation: string }>>(Prisma.sql`
    SELECT digest, operation FROM outbox_agent_mutations WHERE team_id = ${scope.teamId}::uuid
      AND agent_id = ${scope.agentId}::uuid AND key = ${key}`)
  if (bound?.operation !== operation || bound.digest !== digest) {
    throw new OutboxError('OUTBOX_REVISION_CONFLICT', 'This mutation key was used for different input')
  }
}

// Serialize prospect batches across the writer's requests. Keep the lookup within
// the same authoring channel, including drafts that later changed From address.
async function priorFirstContacts(tx: Tx, input: OutboxPrepareInput, addresses: string[]) {
  if (input.channel !== 'email' || input.messages.some(m => m.inReplyToMessageId || m.replacesItemId)) {
    throw new OutboxError('OUTBOX_CHANNEL_UNSUPPORTED', 'Use firstContactOnly for new emails')
  }
  const { agentId, endpointId, teamId, organizationId } = input
  const key = JSON.stringify(['outbox-first-contact', teamId, agentId, endpointId])
  await tx.$queryRaw(Prisma.sql`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
  return tx.outboxItem.findMany({ where: { organizationId, teamId, endpointId, channel: 'email',
    request: { agentId, organizationId, teamId }, recipientAddress: { in: addresses } },
    select: { recipientAddress: true }, distinct: ['recipientAddress'] })
}

export const prepareOutboxItems = async (tx: Tx, input: OutboxPrepareInput): Promise<OutboxPrepareResult> => {
  const senderIdentity = input.privateFrom ? [input.privateFrom.ownerUserId, input.privateFrom.address] : []
  const digest = digestOf([input.endpointId, input.request, 'title' in input.request ? input.runId : null,
    input.messages, ...senderIdentity, ...(input.firstContactOnly ? [{ firstContactOnly: true }] : [])])
  if (input.idempotencyKey) await bindMutation(tx, input, input.idempotencyKey, 'prepare', digest)
  const request = await requestFor(tx, input)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM outbox_requests WHERE id = ${request.id}::uuid FOR UPDATE`)
  if (input.recheck && !await input.recheck(tx)) {
    throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'You can no longer prepare on this channel')
  }
  let privateSender: { id: string; address: string } | undefined
  if (input.privateFrom) {
    if (input.channel !== 'email' || input.messages.some(message => message.inReplyToMessageId))
      throw new OutboxError('OUTBOX_SENDER_UNAVAILABLE', 'Choose a private From address for a first-contact email')
    const selected = await resolveAgentDraftFrom(tx, input, input.privateFrom)
    privateSender = await usePrivateOutboxSender(tx, selected.scope, selected.id)
  }
  const held = await tx.outboxItem.findMany({ where: { requestId: request.id }, select: {
    id: true, recipientAddress: true, intentId: true, intentDigest: true,
    endpointId: true, emailSenderEndpointId: true, emailTo: true, recipientName: true,
    recipientBusiness: true, recipientRole: true,
  } })
  const seen = new Set(held.map(row => row.recipientAddress))
  const intents = new Map(held.flatMap(row => row.intentId ? [[row.intentId, row.intentDigest] as const] : []))
  const replaced: string[] = []
  const revisionChannel = await outboxRevisionChannel(tx, input, held.filter(row =>
    input.messages.some(message => message.replacesItemId === row.id)))
  for (const message of input.messages) {
    if (!message.replacesItemId) continue
    const row = held.find(item => item.id === message.replacesItemId)
    if (!row || revisionChannel(row) !== input.endpointId
        || (privateSender && row.emailSenderEndpointId !== privateSender.id)
        || primaryRecipient(input.channel, row) !== outboxAddress(input.channel, message.to.address)) {
      throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'Replacement requires the original request, current sender and primary recipient')
    }
  }
  if (input.idempotencyKey) {
    const receipt = await tx.outboxPrepareMutation.findUnique({ where: {
      requestId_key: { requestId: request.id, key: input.idempotencyKey },
    } })
    if (receipt) {
      if (receipt.digest !== digest) throw new OutboxError('OUTBOX_REVISION_CONFLICT', 'This prepare key was used for different input')
      const result = receipt.result as unknown as OutboxPrepareResult
      return { ...result, replayed: true, request: { ...result.request, created: false, cardMessageId: request.cardMessageId } }
    }
  }
  const addresses = input.channel === 'email' ? input.messages.flatMap(m =>
    m.replacesItemId ? [] : outboxAddress('email', m.to.address) ?? []) : []
  if (input.firstContactOnly) {
    for (const prior of await priorFirstContacts(tx, input, addresses)) seen.add(prior.recipientAddress)
  }
  const suppressed = await newsletterSkippedEmails(tx, { teamId: input.teamId, listId: null, emails: addresses })
  const duplicates: string[] = []
  const refused: OutboxPrepareResult['refused'] = []
  const rows: Prisma.OutboxItemCreateManyInput[] = []
  for (const message of input.messages) {
    const address = outboxAddress(input.channel, message.to.address)
    if (!address) {
      const reason = input.channel === 'apple_business' ? 'Use the customer identifier from the Apple conversation'
        : input.channel === 'sms' ? 'not a mobile number in international form, like +447700900123' : 'not an email address'
      refused.push({ address: message.to.address, reason })
      continue
    }
    if (message.replacesItemId) {
      const target = held.find(row => row.id === message.replacesItemId)!
      if (message.findings || message.evidence || message.sendAt || message.to.name !== target.recipientName
          || (message.to.business && message.to.business !== target.recipientBusiness)
          || (message.to.role && message.to.role !== target.recipientRole)) {
        refused.push({ address, reason: 'Replace the words and reason only. The recipient, evidence and schedule stay with the original item.' })
        continue
      }
      const result = await reviseOutboxItems(tx, input, [{ itemId: message.replacesItemId,
        expectedRevision: message.expectedRevision, subject: message.subject,
          body: message.body, reason: message.reason }],
        input.now, { writableEndpoints: [input.endpointId], requestId: request.id, address })
      if (result.revised.length) replaced.push(message.replacesItemId)
      else refused.push({ address, reason: result.refused[0]!.reason })
      continue
    }
    const intentDigest = digestOf([input.endpointId, message, ...senderIdentity])
    if (message.intentId && intents.has(message.intentId) && intents.get(message.intentId) !== intentDigest) {
      refused.push({ address, reason: 'This send intent already has different content. Replace its item explicitly.' })
      continue
    }
    const deliberate = message.intentId && !input.firstContactOnly && !input.implicitIntentIds?.has(message.intentId)
    if (deliberate ? intents.has(message.intentId!) : seen.has(address)) {
      duplicates.push(address)
      continue
    }
    if (suppressed.has(address)) {
      refused.push({ address, reason: 'This address cannot receive email from this team. Leave it out of this batch.' })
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
    const binding = message.inReplyToMessageId
      ? await prepareOutboxReplyBinding(tx, input, address, message.inReplyToMessageId) : null
    if ((message.inReplyToMessageId || input.channel === 'apple_business') && !binding) {
      refused.push({ address, reason: 'Read the latest message on this recipient’s channel before preparing a follow-up.' })
      continue
    }
    seen.add(address)
    if (message.intentId) intents.set(message.intentId, intentDigest)
    rows.push({
      id: randomUUID(), ...binding, intentId: message.intentId ?? null,
        intentDigest: message.intentId ? intentDigest : null,
      agentBody: words.body, agentSubject: words.subject, body: words.body, channel: input.channel,
      ...(privateSender ? { emailSenderEndpointId: privateSender.id, emailSenderAddress: privateSender.address } : {}),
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
  const result = { created: rows.map(row => ({ address: row.recipientAddress, id: row.id! })),
    duplicates, refused, replaced, request }
  if (input.idempotencyKey) await tx.outboxPrepareMutation.create({ data: {
    requestId: request.id, key: input.idempotencyKey, digest, result,
  } })
  return result
}

/**
 * The agent's rewrite of messages a person sent back with a note: each goes
 * back to To review marked rewritten, with the note still beside it, so the
 * change is checked rather than trusted. Only the agent's own, and only while
 * it is with the agent.
 */
export const reviseOutboxItems = async (
  tx: Tx, scope: OutboxAgentScope, revisions: readonly OutboxRevision[], now: Date,
  options: {
    key?: string
    checks?: ReadonlyMap<string, (tx: Tx) => Promise<boolean>>
    writableEndpoints?: readonly string[]
    requestId?: string
    address?: string
  } = {},
): Promise<{ revised: string[]; refused: Array<{ itemId: string; reason: string }> }> => {
  const revised: string[] = []
  const refused: Array<{ itemId: string; reason: string }> = []
  if (options.key) await bindMutation(tx, scope, options.key, 'revise', digestOf(revisions))
  // Lock in stable order when two batches overlap, before checking revision or replay.
  if (revisions.length) await tx.$queryRaw(Prisma.sql`SELECT i.id FROM outbox_items i
    JOIN outbox_requests r ON r.id = i.request_id WHERE i.id IN (${Prisma.join(revisions.map(r => Prisma.sql`${r.itemId}::uuid`))})
      AND i.organization_id = ${scope.organizationId}::uuid AND i.team_id = ${scope.teamId}::uuid
      AND r.agent_id = ${scope.agentId}::uuid ORDER BY i.id FOR UPDATE OF i`)
  const rows = await tx.outboxItem.findMany({ where: { id: { in: revisions.map(revision => revision.itemId) },
    organizationId: scope.organizationId, teamId: scope.teamId, request: { agentId: scope.agentId },
    ...(options.requestId ? { requestId: options.requestId } : {}) },
    select: { id: true, channel: true, status: true, revision: true, endpointId: true, emailSenderEndpointId: true,
      emailTo: true, recipientAddress: true } })
  const revisionChannel = await outboxRevisionChannel(tx, scope, rows)
  const byId = new Map(rows.map(row => [row.id, row]))
  const checked = new Map<string, boolean>()
  for (const revision of revisions) {
    const row = byId.get(revision.itemId)
    if (!row) {
      refused.push({ itemId: revision.itemId, reason: 'no message of yours has that id' })
      continue
    }
    const sender = revisionChannel(row)
    if (options.checks && !checked.has(sender)) {
      checked.set(sender, Boolean(await options.checks.get(sender)?.(tx)))
    }
    if ((options.writableEndpoints && !options.writableEndpoints.includes(sender)) || checked.get(sender) === false) {
      refused.push({ itemId: revision.itemId, reason: 'you cannot edit drafts on this Clients channel' })
      continue
    }
    if (options.address && primaryRecipient(row.channel, row) !== options.address) {
      refused.push({ itemId: revision.itemId, reason: 'the primary recipient changed' })
      continue
    }
    const digest = digestOf(revision)
    if (options.key) {
      const receipt = await tx.outboxRevisionMutation.findUnique({ where: {
        itemId_key: { itemId: revision.itemId, key: options.key },
      } })
      if (receipt) {
        if (receipt.digest === digest) revised.push(revision.itemId)
        else refused.push({ itemId: revision.itemId, reason: 'this revision key was used for different input' })
        continue
      }
    }
    const statusReason: Record<string, string> = { scheduled: 'a person must cancel the schedule first',
      skipped: 'a person must reopen this item first', sending: 'this item is being sent', sent: 'this item was sent' }
    if (row.status !== 'with_agent' && !(row.status === 'to_review' && revision.expectedRevision !== undefined)) {
      refused.push({ itemId: revision.itemId, reason: statusReason[row.status] ?? 'read the current revision before replacing this draft' })
      continue
    }
    if (revision.expectedRevision !== undefined && revision.expectedRevision !== row.revision) {
      refused.push({ itemId: revision.itemId, reason: 'the draft changed; read its current revision' })
      continue
    }
    let words
    try {
      words = outboxMessageFor(OutboxChannelSchema.parse(row.channel), revision)
    } catch (error) {
      if (!(error instanceof OutboxError)) throw error
      refused.push({ itemId: revision.itemId, reason: error.message })
      continue
    }
    const moved = await tx.outboxItem.updateMany({ where: { id: revision.itemId, status: row.status,
      revision: revision.expectedRevision ?? row.revision }, data: {
      contentSession: null, contentAuthorId: scope.agentId, contentAuthorKind: 'agent',
      agentBody: words.body, agentSubject: words.subject, body: words.body, failedAt: null, failureCode: null,
      ...(revision.reason ? { reason: revision.reason } : {}), revision: { increment: 1 }, rewrittenAt: now,
      status: 'to_review', subject: words.subject,
    } })
    if (moved.count === 1) {
      row.revision++
      row.status = 'to_review'
      revised.push(revision.itemId)
      if (options.key) await tx.outboxRevisionMutation.create(
        { data: { itemId: revision.itemId, key: options.key, digest } })
    } else refused.push({ itemId: revision.itemId, reason: 'a person answered it meanwhile' })
  }
  return { refused, revised }
}
