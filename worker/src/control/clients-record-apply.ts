import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_AGENT_WAKE_TOPIC,
  COMMS_ATTENTION_ALERT_TOPIC,
  COMMS_RECORD_RATE_LIMITS,
  CommsAgentWakeJobPayloadSchema,
  CommsAttentionAlertJobPayloadSchema,
  commsScreeningClear,
  type ClientTaskReference,
  type CommsCustomerAttentionReason,
  type CommsRecordNotify,
  type CommsRecordStatus,
  type CommsRecordValue,
} from '@nessie/schemas'
import { appendCommsConversationNote, lockCommsConversation } from '@nessie/team-admin'

/*
 * The applier of `clients_record` (docs/standards/clients-records.md). One
 * entry, written under the conversation's locks in one transaction, after
 * every structural check is made again there: the token's conversation and
 * channel, its revision and send fence, its customer message still the newest,
 * the agent's role and its pinned authority, nobody handling the conversation,
 * the one entry per message and kind, and the limits. Then code
 * applies the entry by its kind and nothing else: no model reads the entry on
 * the way, and no argument names what it is applied to — the conversation,
 * stream, message and customer address are the token's and the stream's.
 *
 * - `outcome` and `notify` are rows; `notify` queues one attention alert that
 *   pauses nothing.
 * - `note` is an internal note authored by the agent, which a later run reads
 *   between markers.
 * - `return_at` queues this conversation's own `comms.agent.wake` at its time,
 *   carrying the entry id and nothing else.
 * - `stage` and `follow_up` are written `awaiting_approval` inside their
 *   approval's transaction; only a person's Approve applies them.
 */

export const CLIENTS_RECORD_CHANGED = 'The conversation changed since you read it. Read it again with clients_read '
  + 'and record against the new replyToken.'
export const CLIENTS_RECORD_ROLE = 'Your role on this channel changed, so nothing was recorded. Do not record anything '
  + 'in this conversation.'
export const CLIENTS_RECORD_CLIENT_CHANGED = 'This customer is now linked to a different client record. Read the '
  + 'conversation again before you propose anything.'
export const CLIENTS_RECORD_PERSON_HANDLING = 'A person is handling this conversation. Do not record anything.'
export const CLIENTS_RECORD_CUSTOMER_LIMIT = 'You have recorded this kind of entry for this customer as often as a '
  + 'day allows. Do not record it again today.'
export const CLIENTS_RECORD_CHANNEL_LIMIT = 'This kind of entry has been recorded on this channel as often as an hour '
  + 'allows. Do not record it again now.'
export const CLIENTS_RECORD_SCREENED = 'A stage change or a next step needs a customer message that was checked and '
  + 'read as an ordinary message, and this one was not, or not yet. Do not propose it; record an outcome or a note, '
  + 'or hand the conversation to a person.'
export const CLIENTS_RECORD_NO_RECORD = 'This customer is not linked to a client record, so there is no stage or next '
  + 'step to propose. Record an outcome or a note instead.'
export const CLIENTS_RECORD_ASSIGNEE = 'That person does not answer this channel. Choose someone who holds a role '
  + 'on it, or leave the next step to a person.'

const HOUR_MS = 60 * 60 * 1000

/**
 * Thrown inside the writing transaction so nothing it wrote, an approval included, survives. A refusal is
 * its message too, so every caller of the writer reads the sentence the agent is told, not a generic error.
 */
export class RecordNotWritten extends Error {
  constructor(readonly outcome: { refusal: string } | { existing: { id: string; status: CommsRecordStatus } }) {
    super('refusal' in outcome ? outcome.refusal : 'clients record entry not written')
  }
}

/** The reply token's conversation, stream, message, revision and send fence. */
export type RecordToken = { c: string; s: string; m: string; r: number; f: number }

const sameReference = (left: ClientTaskReference, right: ClientTaskReference): boolean =>
  left.provider === right.provider && left.teamId === right.teamId && left.objectId === right.objectId
  && left.recordId === right.recordId

export type RecordWrite = {
  entryId: string
  token: RecordToken
  endpoint: { id: string; organizationId: string; teamId: string }
  agentId: string
  runId: string
  customerAddress: string
  entry: CommsRecordValue
  /** A validated `return_at` time. */
  wakeAt?: Date
  /** A `stage` or `follow_up` entry's approval, created in the same transaction. */
  approvalRequestId?: string
  /**
   * A `stage` or `follow_up` entry's checks under the locks: the client record
   * it was proposed for, frozen, which the conversation must still point at,
   * and the next step's assignee.
   */
  needsApproval?: { frozenRecord: ClientTaskReference
    clientRecord: (tx: Prisma.TransactionClient) => Promise<ClientTaskReference | null>
    assignee?: (tx: Prisma.TransactionClient) => Promise<boolean> }
  /** The agent's role and pinned authority on the channel, prepared before the locks and checked under them. */
  authority: (tx: Prisma.TransactionClient) => Promise<boolean>
  now: Date
}

const NOTIFY_REASONS: Readonly<Record<CommsRecordNotify, CommsCustomerAttentionReason>> = {
  hot_lead: 'customer_hot_lead',
  complaint: 'customer_complaint',
  needs_review: 'customer_needs_review',
}

/** The status an entry is written with. */
const statusOf = (entry: CommsRecordValue): CommsRecordStatus =>
  entry.kind === 'return_at' ? 'scheduled'
    : entry.kind === 'stage' || entry.kind === 'follow_up' ? 'awaiting_approval' : 'applied'

/** The checks every kind shares, under the locks. */
const checkUnderLocks = async (tx: Prisma.TransactionClient, input: RecordWrite): Promise<void> => {
  const { token, entry } = input
  const locked = await lockCommsConversation(tx, token.c)
  if (locked?.endpointId !== input.endpoint.id) throw new RecordNotWritten({ refusal: CLIENTS_RECORD_CHANGED })
  const existing = await tx.commsRecordEntry.findUnique({ where: { conversationId_inboundMessageId_kind: {
    conversationId: token.c, inboundMessageId: token.m, kind: entry.kind } }, select: { id: true, status: true } })
  if (existing) throw new RecordNotWritten({ existing })
  const [conversation, latest] = await Promise.all([
    tx.commsConversation.findFirst({ where: { id: token.c, organizationId: input.endpoint.organizationId },
      select: { assignedUserId: true, automationPausedAt: true, revision: true, sendFenceRevision: true } }),
    // The newest customer message, answered or not: a return time may follow the reply.
    tx.commsMessage.findFirst({ where: { conversationId: token.c, kind: 'inbound', importedAt: null,
      providerDeletedAt: null }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { id: true, streamId: true } }),
  ])
  if (!conversation || latest?.id !== token.m || latest.streamId !== token.s
    || conversation.revision !== token.r || conversation.sendFenceRevision !== token.f) {
    throw new RecordNotWritten({ refusal: CLIENTS_RECORD_CHANGED })
  }
  // A role removed, turned to `read` or re-granted by someone else since the run read it writes nothing.
  if (!await input.authority(tx)) throw new RecordNotWritten({ refusal: CLIENTS_RECORD_ROLE })
  if (conversation.assignedUserId || conversation.automationPausedAt) {
    throw new RecordNotWritten({ refusal: CLIENTS_RECORD_PERSON_HANDLING })
  }
  // The endpoint's lock is held: no other entry on this channel is counted or written meanwhile.
  const limits = COMMS_RECORD_RATE_LIMITS[entry.kind]
  const [customerDay, channelHour] = await Promise.all([
    tx.commsRecordEntry.count({ where: { endpointId: input.endpoint.id, customerAddress: input.customerAddress,
      kind: entry.kind, createdAt: { gt: new Date(input.now.getTime() - 24 * HOUR_MS) } } }),
    tx.commsRecordEntry.count({ where: { endpointId: input.endpoint.id, kind: entry.kind,
      createdAt: { gt: new Date(input.now.getTime() - HOUR_MS) } } }),
  ])
  if (customerDay >= limits.perCustomerPerDay) throw new RecordNotWritten({ refusal: CLIENTS_RECORD_CUSTOMER_LIMIT })
  if (channelHour >= limits.perEndpointPerHour) throw new RecordNotWritten({ refusal: CLIENTS_RECORD_CHANNEL_LIMIT })
  if (entry.kind === 'stage' || entry.kind === 'follow_up') {
    // Never written without its approval and its checks, whoever calls.
    if (!input.needsApproval || !input.approvalRequestId) {
      throw new RecordNotWritten({ refusal: CLIENTS_RECORD_SCREENED })
    }
    // Only a finished, confident `ordinary` lets a person be asked; a missing verdict refuses.
    const screened = await tx.commsMessage.findUnique({ where: { id: token.m },
      select: { screeningState: true, screeningVerdict: true, screeningProbability: true } })
    const screening = screened?.screeningState
      ? { state: screened.screeningState, verdict: screened.screeningVerdict, probability: screened.screeningProbability }
      : null
    if (!commsScreeningClear(screening)) throw new RecordNotWritten({ refusal: CLIENTS_RECORD_SCREENED })
    const current = await input.needsApproval.clientRecord(tx)
    if (!current) throw new RecordNotWritten({ refusal: CLIENTS_RECORD_NO_RECORD })
    if (!sameReference(current, input.needsApproval.frozenRecord)) {
      throw new RecordNotWritten({ refusal: CLIENTS_RECORD_CLIENT_CHANGED })
    }
    if (input.needsApproval.assignee && !await input.needsApproval.assignee(tx)) {
      throw new RecordNotWritten({ refusal: CLIENTS_RECORD_ASSIGNEE })
    }
  }
}

/**
 * The entry and what it applies, in the caller's transaction. Throws
 * `RecordNotWritten` for a refusal or an entry that already exists.
 */
export const writeClientsRecordEntry = async (
  tx: Prisma.TransactionClient,
  input: RecordWrite,
): Promise<{ status: CommsRecordStatus }> => {
  await checkUnderLocks(tx, input)
  const { entry, token, endpoint } = input
  const note = entry.kind === 'note'
    ? await appendCommsConversationNote(tx, { conversationId: token.c, body: entry.text,
      authorAgentId: input.agentId, now: input.now })
    : null
  const status = statusOf(entry)
  await tx.commsRecordEntry.create({ data: {
    id: input.entryId, organizationId: endpoint.organizationId, teamId: endpoint.teamId, endpointId: endpoint.id,
    conversationId: token.c, inboundMessageId: token.m, streamId: token.s, agentId: input.agentId,
    runId: input.runId, customerAddress: input.customerAddress, kind: entry.kind, value: entry, status,
    approvalRequestId: input.approvalRequestId ?? null, noteMessageId: note?.id ?? null,
    wakeAt: input.wakeAt ?? null, settledAt: status === 'applied' ? input.now : null,
    ...(input.needsApproval ? { clientRecordRef: input.needsApproval.frozenRecord } : {}),
  } })
  if (entry.kind === 'return_at' && input.wakeAt) {
    await enqueueQueueJob(tx, {
      topic: COMMS_AGENT_WAKE_TOPIC,
      payload: CommsAgentWakeJobPayloadSchema.parse({ conversationId: token.c, recordEntryId: input.entryId }),
      availableAt: input.wakeAt,
      idempotencyKey: `clients-record-return:${token.c}:${input.entryId}`,
    })
  }
  if (entry.kind === 'notify') {
    const eventKey = `clients-attention:record:${token.c}:${input.entryId}`
    await enqueueQueueJob(tx, {
      topic: COMMS_ATTENTION_ALERT_TOPIC,
      payload: CommsAttentionAlertJobPayloadSchema.parse({ reason: NOTIFY_REASONS[entry.reason],
        conversationId: token.c, eventKey, agentId: input.agentId }),
      idempotencyKey: eventKey,
    })
  }
  return { status }
}
