import type { Prisma } from '@prisma/client'

/** Apply before ordering by occurredAt DESC, id DESC. A disposition such as
 * noReplyNeededAt describes work on the message and is not transport evidence. */
export const outboxFollowupInboundWhere = (input: {
  channel: import('@nessie/schemas').OutboxChannel
  conversationId: string
  streamId: string
}): Prisma.CommsMessageWhereInput => ({
  conversationId: input.conversationId,
  streamId: input.streamId,
  kind: 'inbound',
  salesInboundKind: 'customer',
  providerDeletedAt: null,
  providerMessageId: { not: null },
  ...(input.channel === 'email' ? { rfcMessageId: { not: null } } : {}),
})
