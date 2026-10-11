import { Prisma, type PrismaClient } from '@prisma/client'
import {
  CommsDeliveryStateSchema,
  type CommsLatestDelivery,
  type CommsLatestMessage,
} from '@nessie/schemas'

type DeliveryRow = {
  conversation_id: string
  kind: 'inbound' | 'outbound'
  occurred_at: Date
  delivery_state: string | null
  delivered_at: Date | null
  read_at: Date | null
}

/**
 * The Inbox row's ticks: how each conversation's latest message is faring,
 * for the conversations whose latest message is a reply. It reads the same
 * row the preview does (`message-preview.ts`'s order, notes excluded) and
 * keeps it only at the preview's instant, so a row never draws one message's
 * ticks beside another's words. Conversations a customer wrote to last cost
 * no read.
 */
export const loadCommsLatestDeliveries = async (
  prisma: PrismaClient,
  latestMessages: ReadonlyMap<string, CommsLatestMessage>,
): Promise<Map<string, CommsLatestDelivery>> => {
  const replied = [...latestMessages].flatMap(([id, latest]) => latest.kind === 'outbound' ? [id] : [])
  if (replied.length === 0) return new Map()
  const rows = await prisma.$queryRaw<DeliveryRow[]>(Prisma.sql`
    SELECT DISTINCT ON (conversation_id)
      conversation_id::text AS conversation_id,
      kind::text AS kind,
      occurred_at,
      delivery_state::text AS delivery_state,
      delivered_at,
      read_at
    FROM comms_messages
    WHERE conversation_id = ANY(${replied}::uuid[])
      AND kind IN ('inbound', 'outbound')
    ORDER BY conversation_id, occurred_at DESC, id DESC
  `)
  return new Map(rows.flatMap((row): Array<[string, CommsLatestDelivery]> =>
    row.kind === 'outbound' && row.occurred_at.toISOString() === latestMessages.get(row.conversation_id)?.occurredAt
      ? [[row.conversation_id, {
        deliveryState: CommsDeliveryStateSchema.nullable().parse(row.delivery_state),
        deliveredAt: row.delivered_at?.toISOString() ?? null,
        readAt: row.read_at?.toISOString() ?? null,
      }]]
      : []))
}
