import { Prisma, type PrismaClient } from '@prisma/client'

/*
 * Delivery and read receipts for Clients replies
 * (docs/standards/clients-meta-channels.md, "Receipts"). A receipt only ever
 * fills `delivered_at` or `read_at` on a reply the provider accepted
 * (`delivery_state = 'sent'`), each once: a reply never moves backwards, an
 * uncertain or refused send is never settled by a receipt, and two replicas
 * applying the same receipt write nothing twice. A read is a delivery too.
 * The instant recorded is the report's, never earlier than the reply itself.
 */

type Client = PrismaClient | Prisma.TransactionClient

export type CommsReceiptKind = 'delivered' | 'read'

const utc = (at: Date) => at.toISOString()

const assignments = (kind: CommsReceiptKind, at: Date) => {
  const stamp = Prisma.sql`GREATEST(m.occurred_at, ${utc(at)}::timestamp(3))`
  return kind === 'read'
    ? { set: Prisma.sql`read_at = ${stamp}, delivered_at = COALESCE(m.delivered_at, ${stamp})`,
      unset: Prisma.sql`m.read_at IS NULL` }
    : { set: Prisma.sql`delivered_at = ${stamp}`, unset: Prisma.sql`m.delivered_at IS NULL` }
}

/**
 * A watermark receipt (Meta): every reply on the stream sent at or before
 * `through`, or at or before the newest reply it names by provider id. One
 * UPDATE; answers how many replies it moved.
 */
export const applyCommsStreamReceipt = async (
  client: Client,
  input: {
    streamId: string
    kind: CommsReceiptKind
    through: Date | null
    providerMessageIds: readonly string[]
    at: Date
  },
): Promise<number> => {
  if (!input.through && input.providerMessageIds.length === 0) return 0
  const { set, unset } = assignments(input.kind, input.at)
  const through = input.through
    ? Prisma.sql`${utc(input.through)}::timestamp(3)` : Prisma.sql`NULL::timestamp(3)`
  const named = input.providerMessageIds.length === 0 ? Prisma.sql`NULL::timestamp(3)` : Prisma.sql`(
    SELECT max(n.occurred_at) FROM comms_messages AS n
    WHERE n.stream_id = ${input.streamId}::uuid AND n.kind = 'outbound'
      AND n.provider_message_id = ANY(${[...input.providerMessageIds]}::text[]))`
  return client.$executeRaw`
    UPDATE comms_messages AS m SET ${set}
    WHERE m.stream_id = ${input.streamId}::uuid AND m.kind = 'outbound'
      AND m.delivery_state = 'sent' AND ${unset}
      AND m.occurred_at <= GREATEST(${through}, ${named})`
}

/** A per-message receipt (an SMS status callback): that one reply, and nothing sent beside it. */
export const applyCommsMessageReceipt = async (
  client: Client,
  input: { messageId: string; kind: CommsReceiptKind; at: Date },
): Promise<number> => {
  const { set, unset } = assignments(input.kind, input.at)
  return client.$executeRaw`
    UPDATE comms_messages AS m SET ${set}
    WHERE m.id = ${input.messageId}::uuid AND m.kind = 'outbound'
      AND m.delivery_state = 'sent' AND ${unset}`
}
