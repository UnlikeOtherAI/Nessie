import { Prisma } from '@prisma/client'
import { MESSAGE_PRESENTS_LINK, presentedTicketIdsOf } from '@nessie/schemas'

/**
 * The projection of a message's ticket references into `entity_links`
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md).
 *
 * A projection, never an authority. It follows the `message_embeddings`
 * contract: written in the transaction that writes its source, fenced by what
 * that write read, and removed with its source (the trigger
 * `messages_entity_links_removed`). Every read admits the live source again,
 * so a row can never say more than its message does now.
 */

/** The one content link written today: a message presenting a ticket. */
export const MESSAGE_PRESENTS_LINK_TYPE: string = MESSAGE_PRESENTS_LINK.id

/** The rows follow the metadata this call read; a write that changed it projects its own. */
const fenceOf = (message: { id: string; metadata: unknown }) => Prisma.sql`
  m.id = ${message.id}::uuid AND m.metadata = ${JSON.stringify(message.metadata ?? {})}::jsonb`

const insert = (tx: Prisma.TransactionClient, message: { id: string; metadata: unknown }, taskIds: string[]) =>
  tx.$executeRaw(Prisma.sql`
    INSERT INTO entity_links (organization_id, link_type, to_kind, to_id, source_kind, source_id)
    SELECT c.organization_id, ${MESSAGE_PRESENTS_LINK_TYPE}, 'ticket', presented, 'message', m.id
    FROM messages m
    JOIN threads t ON t.id = m.thread_id
    JOIN channels c ON c.id = t.channel_id
    CROSS JOIN unnest(${taskIds}::uuid[]) AS presented
    WHERE ${fenceOf(message)} AND m.deleted_at IS NULL
    ON CONFLICT ON CONSTRAINT entity_links_pkey DO NOTHING`)

/**
 * A new message's projection. A message that names no ticket writes nothing,
 * which is nearly every message, so the common case costs no statement.
 */
export const projectCreatedMessageTicketLinks = async (
  tx: Prisma.TransactionClient,
  message: { id: string; metadata: unknown },
): Promise<void> => {
  const taskIds = presentedTicketIdsOf(message.metadata)
  if (taskIds) await insert(tx, message, taskIds)
}

/**
 * A message whose metadata was replaced: its rows become the tickets it names
 * now. Rows the new version no longer names go in the same transaction, so a
 * replay cannot duplicate one and a new version replaces the old one's rows.
 * The primary key is the uniqueness key.
 */
export const replaceMessageTicketLinks = async (
  tx: Prisma.TransactionClient,
  message: { id: string; metadata: unknown },
): Promise<void> => {
  const taskIds = presentedTicketIdsOf(message.metadata) ?? []
  await tx.$executeRaw(Prisma.sql`
    DELETE FROM entity_links l
    USING messages m
    WHERE l.source_kind = 'message' AND l.source_id = m.id AND ${fenceOf(message)}
      AND NOT (l.to_id = ANY(${taskIds}::uuid[]))`)
  if (taskIds.length > 0) await insert(tx, message, taskIds)
}
