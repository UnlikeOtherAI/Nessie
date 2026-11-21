import type { Prisma } from '@prisma/client'
import type { OutboxChannel } from '@nessie/schemas'
import { outboxFollowupInboundWhere } from './followup-inbound.js'

/** Authorise the stream before reading it. During preparation/dispatch, use the locked transaction. */
export const latestOutboxReplyAnchor = async (
  db: Pick<Prisma.TransactionClient, 'commsMessage'>, conversationId: string, streamId: string, channel: OutboxChannel,
): Promise<string | null> => {
  const row = await db.commsMessage.findFirst({
    where: outboxFollowupInboundWhere({ conversationId, streamId, channel }),
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  })
  return row?.id ?? null
}
