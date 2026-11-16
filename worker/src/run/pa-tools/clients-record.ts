import { randomUUID } from 'node:crypto'

import type { Prisma } from '@prisma/client'
import { clientsWritersEnabled } from '@nessie/config'
import { writeAuditEntry } from '@nessie/db'
import {
  CLIENTS_REPLY_PURPOSE,
  ClientsRecordInputSchema,
  commsRecordDueDateAcceptable,
  commsRecordReturnAt,
  commsScreeningClear,
  type CommsRecordStatus,
  type CommsRecordValue,
} from '@nessie/schemas'
import { TooManyPendingApprovalsError, commsConversationClientRecord, commsReplyWindow,
  decodeClientsReplyToken } from '@nessie/team-admin'
import type { ZodError } from 'zod'

import { RecordNotWritten, writeClientsRecordEntry, CLIENTS_RECORD_NO_RECORD, CLIENTS_RECORD_SCREENED,
  type RecordWrite } from '../../control/clients-record-apply.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { openRecordApproval } from './clients-record-approval.js'
import { agentClientChannels, agentConversation, runConversationId, stampClientsRead } from './clients-conversations.js'
import { prepareRoleAuthority } from './clients-tools.js'

/*
 * `clients_record`, the customer run's closed form
 * (docs/standards/clients-records.md). The arguments are a replyToken and one
 * entry of one kind; everything the entry is applied to — the conversation,
 * the stream, the customer message, the customer's address and their client
 * record — is the token's, the stream's and the record link's, checked here
 * and again under the conversation's locks by `writeClientsRecordEntry`.
 * Nothing here reads what an entry means.
 */

type ClientsToolResult = { outputPreview: string; deliveredToConversation?: boolean }

/** Until the writers release (`NESSIE_CLIENTS_WRITERS`), no run records: the previous build cannot read it. */
export const CLIENTS_RECORD_NOT_AVAILABLE = 'clients_record is not available yet. Answer with clients_reply, '
  + 'or use clients_handover for a person.'

export const CLIENTS_RECORD_NOT_THIS_RUN = 'Record only on this customer’s Clients reply run, with the replyToken '
  + 'your latest clients_read gave you.'
export const CLIENTS_RECORD_WEBSITE = 'A website visitor has no client record, so a stage change or a next step '
  + 'cannot be proposed here. Record an outcome or a note, or hand the conversation to a person.'
export const CLIENTS_RECORD_RETURN_WINDOW = 'return_at must be at least 5 minutes and at most 30 days from now.'
export const CLIENTS_RECORD_RETURN_CLOSED = 'On this channel you may only write within 24 hours of the customer’s '
  + 'last message, and that time is after the window closes. Choose an earlier time or do not come back.'
export const CLIENTS_RECORD_DUE_DATE = 'dueDate must be today or later, and within a year.'
export const CLIENTS_RECORD_GONE = 'This conversation’s customer message is no longer there. Read the conversation '
  + 'again with clients_read.'

const INSTRUCTION: Readonly<Record<CommsRecordStatus | 'note', string>> = {
  applied: 'Recorded. Carry on with the conversation.',
  note: 'Recorded as an internal note. The conversation changed, so read it again with clients_read before you reply.',
  scheduled: 'You will be woken in this conversation at that time. Nothing is sent to the customer by this.',
  awaiting_approval: 'A person decides whether this is applied. Do not tell the customer it is done.',
  woke: 'This return has already happened.',
  dropped: 'This return was dropped.',
  declined: 'A person decided against this. Do not propose it again for this message.',
  expired: 'Nobody decided in time. Do not propose it again for this message.',
  failed: 'This could not be applied. Do not propose it again for this message.',
}

const result = (entryId: string, kind: CommsRecordValue['kind'], status: CommsRecordStatus,
  repeated: boolean): ClientsToolResult => ({
  deliveredToConversation: true,
  outputPreview: JSON.stringify({
    entryId, kind, state: status, ...(repeated ? { alreadyRecorded: true } : {}),
    instruction: kind === 'note' && status === 'applied' && !repeated ? INSTRUCTION.note : INSTRUCTION[status],
  }),
})

/** The schema's refusal as a list a model can act on: each field and what is wrong with it. */
const inputRefusal = (error: ZodError): string => [
  'The entry does not fit the form:',
  ...error.issues.slice(0, 10).map((issue) => `- ${issue.path.join('.') || 'input'}: ${issue.message}`),
  'Give replyToken and entry with one kind and only that kind’s fields.',
].join('\n')

/** Ids and kind only, after the commit and never fatal, as a service request's audit entry is. */
const auditRecorded = async (context: BuiltinToolRuntimeContext, write: RecordWrite, status: CommsRecordStatus,
  roomChannelId: string) => {
  try {
    await writeAuditEntry(context.prisma, {
      organizationId: write.endpoint.organizationId, teamId: write.endpoint.teamId, channelId: roomChannelId,
      actorType: 'agent', actorId: write.agentId, action: 'clients.record.written',
      resourceType: 'comms_record_entry', resourceId: write.entryId, outcome: 'success',
      metadata: { kind: write.entry.kind, status, endpointId: write.endpoint.id, conversationId: write.token.c },
      requestId: context.actorContext.actionContext.requestId,
    })
  } catch {
    console.error('[audit] Failed to emit audit event:', 'clients.record.written', write.entryId)
  }
}

export const runClientsRecordTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  if (!clientsWritersEnabled()) throw new Error(CLIENTS_RECORD_NOT_AVAILABLE)
  const parsed = ClientsRecordInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(inputRefusal(parsed.error))
  const token = decodeClientsReplyToken(parsed.data.replyToken)
  // The run's own conversation only: a token for any other is refused before anything is read.
  if (!token || context.actorContext.actionContext.purpose !== CLIENTS_REPLY_PURPOSE
    || token.c !== runConversationId(context)) throw new Error(CLIENTS_RECORD_NOT_THIS_RUN)
  const target = await agentConversation(context, await agentClientChannels(context), token.c)
  stampClientsRead(context, [target.channel])
  const { prisma } = context
  // Prepared before any lock; the writer checks it again under the conversation's locks.
  const authority = await prepareRoleAuthority(context, target.channel)
  const [endpoint, stream, inbound, conversation] = await Promise.all([
    prisma.commsEndpoint.findUniqueOrThrow({ where: { id: target.channel.endpointId }, select: {
      id: true, organizationId: true, teamId: true, label: true, roomChannelId: true, provider: true } }),
    prisma.commsStream.findFirst({ where: { id: token.s, endpointId: target.channel.endpointId,
      conversations: { some: { conversationId: token.c } } },
    select: { customerAddress: true } }),
    prisma.commsMessage.findFirst({ where: { id: token.m, conversationId: token.c, streamId: token.s,
      kind: 'inbound', providerDeletedAt: null }, select: { occurredAt: true } }),
    // The conversation's own thread in the activity room: the wake opened it, and a card goes there.
    prisma.commsConversation.findUnique({ where: { id: token.c }, select: { agentThreadId: true } }),
  ])
  const roomChannelId = endpoint.roomChannelId
  const threadId = conversation?.agentThreadId
  if (!stream || !inbound || !roomChannelId || !threadId) throw new Error(CLIENTS_RECORD_GONE)
  const entry = parsed.data.entry
  const now = new Date()
  let wakeAt: Date | undefined
  if (entry.kind === 'return_at') {
    wakeAt = commsRecordReturnAt(entry.at, now) ?? undefined
    if (!wakeAt) throw new Error(CLIENTS_RECORD_RETURN_WINDOW)
    const window = commsReplyWindow({ provider: endpoint.provider, lastInboundAt: inbound.occurredAt,
      author: 'agent', humanAgentTag: false, now })
    if (window.closesAt && wakeAt.getTime() >= new Date(window.closesAt).getTime()) {
      throw new Error(CLIENTS_RECORD_RETURN_CLOSED)
    }
  }
  const write: RecordWrite = {
    entryId: randomUUID(), token: { c: token.c, s: token.s, m: token.m, r: token.r, f: token.f }, endpoint,
    agentId: context.agentId, runId: context.run.id, customerAddress: stream.customerAddress, entry,
    ...(wakeAt ? { wakeAt } : {}), authority, now,
  }
  try {
    if (entry.kind !== 'stage' && entry.kind !== 'follow_up') {
      const { status } = await prisma.$transaction((tx) => writeClientsRecordEntry(tx, write))
      await auditRecorded(context, write, status, roomChannelId)
      return result(write.entryId, entry.kind, status, false)
    }
    // A visitor is anonymous: no client record stands behind them, so neither kind is on offer.
    if (endpoint.provider === 'web') throw new Error(CLIENTS_RECORD_WEBSITE)
    if (entry.kind === 'follow_up' && !commsRecordDueDateAcceptable(entry.dueDate, now)) {
      throw new Error(CLIENTS_RECORD_DUE_DATE)
    }
    const assigneeUserId = entry.kind === 'follow_up' ? entry.assigneeUserId : null
    const recordOf = (client: Prisma.TransactionClient | typeof prisma) => commsConversationClientRecord(client, {
      organizationId: endpoint.organizationId, teamId: endpoint.teamId, conversationId: token.c })
    // Asked again under the locks; refused here first, before anything is looked up for a proposal.
    const screening = await prisma.commsMessageScreening.findUnique({ where: { messageId: token.m },
      select: { state: true, verdict: true, probability: true } })
    if (!commsScreeningClear(screening)) throw new Error(CLIENTS_RECORD_SCREENED)
    // The record the proposal is for, frozen in the entry and its approval; Approve applies it to this one only.
    const frozenRecord = await recordOf(prisma)
    if (!frozenRecord) throw new Error(CLIENTS_RECORD_NO_RECORD)
    const needsApproval: NonNullable<RecordWrite['needsApproval']> = {
      frozenRecord, clientRecord: (tx) => recordOf(tx),
      ...(assigneeUserId ? { assignee: async (tx: Prisma.TransactionClient) =>
        await tx.commsEndpointGrant.findUnique({ where: { endpointId_userId: { endpointId: endpoint.id,
          userId: assigneeUserId } }, select: { userId: true } }) !== null } : {}),
    }
    const opened = await openRecordApproval(context, {
      entry: { id: write.entryId, value: entry, conversationId: token.c, inboundMessageId: token.m,
        endpoint: { ...endpoint, roomChannelId }, threadId, clientRecord: frozenRecord },
      write: (tx, approvalRequestId) => writeClientsRecordEntry(tx, { ...write, approvalRequestId, needsApproval }),
    })
    if (!opened.created) {
      const existing = await prisma.commsRecordEntry.findUniqueOrThrow({ where: {
        conversationId_inboundMessageId_kind: { conversationId: token.c, inboundMessageId: token.m,
          kind: entry.kind } }, select: { id: true, status: true } })
      return result(existing.id, entry.kind, existing.status, true)
    }
    await auditRecorded(context, write, 'awaiting_approval', roomChannelId)
    return result(write.entryId, entry.kind, 'awaiting_approval', false)
  } catch (error) {
    if (error instanceof TooManyPendingApprovalsError) throw new Error(`${error.message} Hand the conversation to a person.`)
    if (!(error instanceof RecordNotWritten)) throw error
    if ('refusal' in error.outcome) throw new Error(error.outcome.refusal)
    return result(error.outcome.existing.id, entry.kind, error.outcome.existing.status, true)
  }
}
