import type { PrismaClient } from '@prisma/client'
import {
  COMMS_CONVERSATION_RECORDS_LIMIT,
  CommsRecordValueSchema,
  commsScreeningFlagged,
  type AuthorizedActionContext,
  type CommsConversationRecords,
} from '@nessie/schemas'

import { loadCommsConversationAccess } from './access.js'

/**
 * What customer runs recorded in one conversation, and which of its customer
 * messages the screening flagged, as the Inbox draws them under each message
 * (docs/standards/clients-records.md → "Admin surface"). Whoever may read the
 * conversation may read its entries; a `stage` or `follow_up` entry carries its
 * approval while it waits, and the approval route decides who may press.
 * Null when the reader may not read the conversation.
 */
export const listConversationRecords = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
): Promise<CommsConversationRecords | null> => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access) return null
  const organizationId = actor.tenant.organizationId
  const [entries, screenings] = await Promise.all([
    prisma.commsRecordEntry.findMany({
      where: { organizationId, conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: COMMS_CONVERSATION_RECORDS_LIMIT,
      select: { id: true, inboundMessageId: true, kind: true, status: true, value: true, approvalRequestId: true,
        failureReason: true, createdAt: true, settledAt: true, agent: { select: { id: true, name: true } } },
    }),
    prisma.commsMessageScreening.findMany({
      where: { organizationId, conversationId, state: 'done' },
      orderBy: { createdAt: 'desc' },
      take: COMMS_CONVERSATION_RECORDS_LIMIT,
      select: { messageId: true, state: true, verdict: true, probability: true },
    }),
  ])
  return {
    records: entries.reverse().flatMap((entry) => {
      const value = CommsRecordValueSchema.safeParse(entry.value)
      return value.success && value.data.kind === entry.kind ? [{
        id: entry.id, inboundMessageId: entry.inboundMessageId, kind: entry.kind, status: entry.status,
        value: value.data, agent: entry.agent, approvalId: entry.approvalRequestId,
        failureReason: entry.failureReason, createdAt: entry.createdAt.toISOString(),
        settledAt: entry.settledAt?.toISOString() ?? null,
      }] : []
    }),
    flaggedMessageIds: screenings.filter(commsScreeningFlagged).map((screening) => screening.messageId),
  }
}
