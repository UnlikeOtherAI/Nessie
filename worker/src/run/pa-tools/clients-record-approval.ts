import { randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import {
  APPROVAL_ACTIONS,
  CommsRecordApprovalContextSchema,
  type ApprovalGateMetadata,
  type ClientTaskReference,
  type CommsEndpointProvider,
  type CommsRecordValue,
} from '@nessie/schemas'
import { createApprovalRequestOnce, postApprovalCards, resolveApprovalCardTargets,
  type ApprovalCardTarget } from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { announce, approverAudience } from './clients-service-approval.js'

/*
 * A `stage` or `follow_up` entry's decision (docs/standards/clients-records.md
 * → "Approval"): one `clients.record.apply` approval, opened in the same
 * transaction as the entry it decides — the entry is written by `prepare`, so
 * a refused, duplicated or over-limit entry leaves neither — with its card in
 * the conversation's own thread of the channel's activity room and in the
 * Personal Assistant conversation of each person who holds a role on the
 * channel. The Inbox draws the same decision under the customer's message, and
 * the admin draws the card from the entry itself, as the viewer reads it, so
 * nothing a customer or the agent wrote is stored as the card's sentence. A
 * model that later reads the card reads those fields between markers
 * (`clients-record-card.ts`).
 * Approve applies the entry as the presser (`api/src/services/comms/clients-record-effect.ts`);
 * no standing grant ever applies one.
 */

export type RecordApprovalEntry = {
  id: string
  value: Extract<CommsRecordValue, { kind: 'stage' | 'follow_up' }>
  endpoint: { id: string; label: string; provider: CommsEndpointProvider; organizationId: string; teamId: string
    roomChannelId: string }
  conversationId: string
  inboundMessageId: string
  /** The client record the conversation pointed at when the entry was proposed. */
  clientRecord: ClientTaskReference
  threadId: string
}

/** Thirty minutes is a reply's wait; a person decides a stage or a next step within a day. */
export const CLIENTS_RECORD_APPROVAL_EXPIRY_MS = 24 * 60 * 60 * 1000

/** Everyone who answers or manages the channel: the people who handle its customers. */
const recordApprovers = async (prisma: PrismaClient, endpointId: string): Promise<string[]> => {
  const grants = await prisma.commsEndpointGrant.findMany({ where: { endpointId }, select: { userId: true },
    orderBy: { userId: 'asc' } })
  return [...new Set(grants.map((grant) => grant.userId))]
}

/**
 * The card's stored text: fixed words and the team's own channel name, nothing
 * a customer or an agent wrote. Clients that cannot draw the card show this.
 */
export const recordCardContent = (entry: Pick<RecordApprovalEntry, 'value' | 'endpoint'>): string =>
  entry.value.kind === 'stage'
    ? `The agent proposes a stage change for a customer on ${entry.endpoint.label}. A person decides.`
    : `The agent proposes a next step for a customer on ${entry.endpoint.label}. A person decides.`

const approvalContext = (entry: RecordApprovalEntry) => CommsRecordApprovalContextSchema.parse({ clientsRecord: {
  entryId: entry.id, kind: entry.value.kind, endpointId: entry.endpoint.id, endpointLabel: entry.endpoint.label,
  provider: entry.endpoint.provider, conversationId: entry.conversationId, inboundMessageId: entry.inboundMessageId,
  value: entry.value, clientRecord: entry.clientRecord,
} })

const sameEntry = (entry: RecordApprovalEntry) => (pending: { context: Record<string, unknown> | null }) => {
  const recorded = pending.context?.['clientsRecord'] as Record<string, unknown> | undefined
  return recorded?.['conversationId'] === entry.conversationId
    && recorded['inboundMessageId'] === entry.inboundMessageId && recorded['kind'] === entry.value.kind
}

/**
 * Open the entry's approval, writing the entry itself inside its transaction
 * through `write`. `created: false` is an approval already open for the same
 * customer message and kind: nothing was written.
 */
export const openRecordApproval = async (
  context: BuiltinToolRuntimeContext,
  input: {
    entry: RecordApprovalEntry
    write: (tx: Prisma.TransactionClient, approvalRequestId: string) => Promise<unknown>
  },
): Promise<{ approvalId: string; created: boolean }> => {
  const { entry } = input
  const approverUserIds = await recordApprovers(context.prisma, entry.endpoint.id)
  const approvalRequestId = randomUUID()
  const content = recordCardContent(entry)
  const opened = await createApprovalRequestOnce(context.prisma, {
    id: approvalRequestId,
    action: APPROVAL_ACTIONS.clientsRecordApply,
    actorContext: context.actorContext,
    requester: { agentId: context.agentId },
    reason: entry.value.kind === 'stage' ? 'The agent proposes a stage change for this customer.'
      : 'The agent proposes a next step for this customer.',
    context: approvalContext(entry),
    projectId: null,
    teamId: entry.endpoint.teamId,
    channelId: entry.endpoint.roomChannelId,
    expiresInMs: CLIENTS_RECORD_APPROVAL_EXPIRY_MS,
    approverUserIds,
    lockKey: `clients-record:${entry.conversationId}:${entry.inboundMessageId}:${entry.value.kind}`,
    matches: sameEntry(entry),
    prepare: async (tx) => { await input.write(tx, approvalRequestId) },
  })
  if (!opened.created) return { approvalId: opened.approval.id, created: false }
  // The conversation's own thread first; an approver who cannot read the activity room gets a copy of their own.
  const targets: ApprovalCardTarget[] = await resolveApprovalCardTargets(context.prisma, {
    approverUserIds, organizationId: entry.endpoint.organizationId, teamId: entry.endpoint.teamId,
    originChannelId: entry.endpoint.roomChannelId, originSystemChannelType: 'client_channel',
    originThreadId: entry.threadId,
    preparedAudience: await approverAudience(context, entry.endpoint.organizationId),
  })
  const gate: ApprovalGateMetadata = { action: APPROVAL_ACTIONS.clientsRecordApply, approvalId: opened.approval.id,
    status: 'pending' }
  const cards = await context.prisma.$transaction((tx) => postApprovalCards(tx, {
    agentId: context.agentId, content, gate, targets,
  }))
  await announce(context, entry.endpoint.organizationId, content, cards)
  return { approvalId: opened.approval.id, created: true }
}
