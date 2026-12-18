import type { Prisma } from '@prisma/client'

import { queueCommsCrmSuggestionReview } from './comms-crm-suggestion-queue.js'
import { queueCommsMessageScreening } from './comms-records.js'

/**
 * One customer message stored by a channel Nessie itself carries (website
 * chat, Nessie Support), and what every customer message does on every
 * channel: the CRM suggestion review where the team has a CRM, screening,
 * Needs reply, and the revision and send fence advanced. Called inside the
 * intake's transaction with the endpoint, stream and conversation locked; the
 * caller adds its channel's own after-effects (the widget's event, a wake).
 */
export const storeInboundCommsMessage = async (
  tx: Prisma.TransactionClient,
  endpoint: { organizationId: string; teamId: string },
  input: {
    conversationId: string; streamId: string; providerMessageId: string; text: string
    authorLabel: string | null; now: Date
  },
): Promise<{ messageId: string; revision: number }> => {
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
  await queueCommsMessageScreening(tx, message.id)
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
  return { messageId: message.id, revision: updated.revision }
}
