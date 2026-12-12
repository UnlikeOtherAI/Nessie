import type { PrismaClient } from '@prisma/client'
import {
  COMMS_CONVERSATION_RECORDS_LIMIT,
  ClientTaskReferenceSchema,
  CommsRecordValueSchema,
  commsScreeningFlagged,
  type AuthorizedActionContext,
  type ClientTaskReference,
  type CommsConversationRecords,
  type CommsRecordProposal,
} from '@nessie/schemas'

import { loadCommsConversationAccess } from './access.js'

/**
 * What the viewer's own CRM says about a client record: its name and current
 * stage. Null when it could not be read — the CRM is down, or the viewer may
 * not read that record. Display only; Approve reads the record again.
 */
export type ConversationRecordClientReader = (
  actor: AuthorizedActionContext,
  reference: ClientTaskReference,
) => Promise<{ label: string | null; stage: string | null } | null>

/** Names of people by id, as the viewer may see them; a missing name is one that could not be read. */
export type ConversationRecordPeopleReader = (
  actor: AuthorizedActionContext,
  userIds: string[],
) => Promise<ReadonlyMap<string, string | null>>

export type ConversationRecordReaders = {
  readClient?: ConversationRecordClientReader
  readPeople?: ConversationRecordPeopleReader
}

const quietly = async <T>(work: () => Promise<T>): Promise<T | null> => {
  try { return await work() } catch { return null }
}

/**
 * What customer runs recorded in one conversation, and which of its customer
 * messages the screening flagged, as the Inbox draws them under each message
 * (docs/standards/clients-records.md → "Admin surface"). Whoever may read the
 * conversation may read its entries. A `stage` or `follow_up` entry carries
 * the whole action as the viewer can read it — the client record it was
 * proposed for, that record's name and current stage, the assignee's name —
 * and `canDecide`, true only for somebody who answers or manages the channel,
 * which is who the approval route lets press. Null when the reader may not read
 * the conversation.
 */
export const listConversationRecords = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
  readers: ConversationRecordReaders = {},
): Promise<CommsConversationRecords | null> => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access) return null
  return readConversationRecords(prisma, actor, conversationId, readers)
}

/** The same, for a reader already admitted to the conversation. */
export const readConversationRecords = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
  readers: ConversationRecordReaders = {},
): Promise<CommsConversationRecords> => {
  const organizationId = actor.tenant.organizationId
  const [entries, screenings] = await Promise.all([
    prisma.commsRecordEntry.findMany({
      where: { organizationId, conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: COMMS_CONVERSATION_RECORDS_LIMIT,
      select: { id: true, inboundMessageId: true, kind: true, status: true, value: true, approvalRequestId: true,
        failureReason: true, createdAt: true, settledAt: true, endpointId: true, streamId: true,
        clientRecordRef: true, agent: { select: { id: true, name: true } } },
    }),
    prisma.commsMessage.findMany({
      where: { conversationId, conversation: { organizationId }, screeningState: 'done' },
      orderBy: { createdAt: 'desc' },
      take: COMMS_CONVERSATION_RECORDS_LIMIT,
      select: { id: true, screeningState: true, screeningVerdict: true, screeningProbability: true },
    }),
  ])
  const parsed = entries.reverse().flatMap((entry) => {
    const value = CommsRecordValueSchema.safeParse(entry.value)
    return value.success && value.data.kind === entry.kind ? [{ entry, value: value.data }] : []
  })
  const proposals = parsed.filter(({ value }) => value.kind === 'stage' || value.kind === 'follow_up')
  const endpointIds = [...new Set(proposals.map(({ entry }) => entry.endpointId))]
  const [grants, streams] = await Promise.all([
    actor.actor.actorType === 'user' && endpointIds.length > 0 ? prisma.commsEndpointGrant.findMany({
      where: { endpointId: { in: endpointIds }, userId: actor.actor.actorId }, select: { endpointId: true } }) : [],
    proposals.length > 0 ? prisma.commsStream.findMany({ where: { id: { in: proposals.map(({ entry }) =>
      entry.streamId) } }, select: { id: true, customerDisplayName: true } }) : [],
  ])
  const deciders = new Set(grants.map((grant) => grant.endpointId))
  const assigneeIds = proposals.flatMap(({ value }) => value.kind === 'follow_up' ? [value.assigneeUserId] : [])
  const names = assigneeIds.length > 0 && readers.readPeople
    ? await quietly(() => readers.readPeople!(actor, assigneeIds)) : null
  const clients = new Map<string, { label: string | null; stage: string | null } | null>()
  const proposalOf = async (entry: (typeof parsed)[number]): Promise<CommsRecordProposal | null> => {
    if (entry.value.kind !== 'stage' && entry.value.kind !== 'follow_up') return null
    const reference = ClientTaskReferenceSchema.safeParse(entry.entry.clientRecordRef)
    const key = reference.success ? JSON.stringify(reference.data) : null
    if (reference.success && key && !clients.has(key) && readers.readClient) {
      clients.set(key, await quietly(() => readers.readClient!(actor, reference.data)))
    }
    const client = key ? clients.get(key) ?? null : null
    const customer = streams.find((stream) => stream.id === entry.entry.streamId)?.customerDisplayName ?? null
    return {
      clientRecord: reference.success ? reference.data : null,
      clientLabel: client?.label ?? customer,
      currentStage: entry.value.kind === 'stage' ? client?.stage ?? null : null,
      assigneeName: entry.value.kind === 'follow_up' ? names?.get(entry.value.assigneeUserId) ?? null : null,
    }
  }
  const records: CommsConversationRecords['records'] = []
  for (const item of parsed) {
    const { entry, value } = item
    records.push({
      id: entry.id, inboundMessageId: entry.inboundMessageId, kind: entry.kind, status: entry.status,
      value, agent: entry.agent, approvalId: entry.approvalRequestId, failureReason: entry.failureReason,
      proposal: await proposalOf(item),
      canDecide: (value.kind === 'stage' || value.kind === 'follow_up') && deciders.has(entry.endpointId),
      createdAt: entry.createdAt.toISOString(), settledAt: entry.settledAt?.toISOString() ?? null,
    })
  }
  return {
    records,
    flaggedMessageIds: screenings
      .map((row) => ({ messageId: row.id, state: row.screeningState!, verdict: row.screeningVerdict, probability: row.screeningProbability }))
      .filter(commsScreeningFlagged)
      .map((screening) => screening.messageId),
  }
}
