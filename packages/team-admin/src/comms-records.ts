import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_MESSAGE_SCREENING_TOPIC,
  CommsMessageScreeningJobSchema,
  type ClientTaskReference,
} from '@nessie/schemas'

/*
 * The shared pieces of a customer run's records (docs/standards/clients-records.md)
 * that intake, the worker and the API all reach: the screening job every stored
 * inbound customer message queues, the client record a conversation stands for,
 * and the settlement of a `stage` or `follow_up` card nobody approved.
 */

type Tx = Prisma.TransactionClient

/** Committed with a newly stored inbound customer message, never with a replay or an import. */
export const queueCommsMessageScreening = (tx: Tx, messageId: string): Promise<unknown> => enqueueQueueJob(tx, {
  topic: COMMS_MESSAGE_SCREENING_TOPIC,
  idempotencyKey: `comms-message-screening:${messageId}`,
  payload: CommsMessageScreeningJobSchema.parse({ messageId }),
  maxAttempts: 4,
})

/**
 * The client record a conversation's customer is linked to in the team's CRM,
 * read from structure only: the conversation's first stream's identity, its
 * contact, and that contact's live link under the team's one CRM authority.
 * Null when there is none — a website visitor, or a sender nobody linked yet.
 */
export const commsConversationClientRecord = async (
  client: PrismaClient | Tx,
  input: { organizationId: string; teamId: string; conversationId: string },
): Promise<ClientTaskReference | null> => {
  const [link, authority] = await Promise.all([
    client.commsConversationStream.findFirst({
      where: { conversationId: input.conversationId },
      orderBy: { streamId: 'asc' },
      select: { stream: { select: { identity: { select: { contactId: true } } } } },
    }),
    client.commsCrmAuthority.findUnique({
      where: { organizationId_teamId: { organizationId: input.organizationId, teamId: input.teamId } },
      select: { id: true, provider: true },
    }),
  ])
  const contactId = link?.stream.identity?.contactId
  if (!contactId || !authority) return null
  const record = await client.commsContactRecordLink.findFirst({
    where: { contactId, authorityId: authority.id, revokedAt: null },
    orderBy: { linkedAt: 'desc' },
    select: { recordType: true, providerRecordId: true },
  })
  return record ? { provider: authority.provider, teamId: input.teamId, objectId: record.recordType,
    recordId: record.providerRecordId } : null
}

/**
 * Settle a `stage` or `follow_up` card whose approval can no longer run.
 * False when the approval names no entry still waiting. Nothing is handed
 * over because the agent's replies were never paused for it.
 */
export const settleCommsRecordApprovalDeclined = async (
  tx: Tx,
  input: { approvalRequestId: string; reason: 'cancelled' | 'expired' | 'authority' },
): Promise<boolean> => {
  const settled = await tx.commsRecordEntry.updateMany({
    where: { approvalRequestId: input.approvalRequestId, status: 'awaiting_approval' },
    data: { status: input.reason === 'cancelled' ? 'declined' : input.reason === 'authority' ? 'failed' : 'expired',
      failureReason: input.reason,
      settledAt: new Date() },
  })
  return settled.count === 1
}
