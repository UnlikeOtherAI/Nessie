import { Prisma, type PrismaClient } from '@prisma/client'

/**
 * A person's read marker on a Clients conversation and the unread count it
 * gives each Inbox row (docs/plans/2026-09-28-comms/inbox.md §2, §6).
 *
 * The marker is the arrival time of the newest message the opening read could
 * see, never the wall clock: a message whose intake had not committed when the
 * marker was written arrives after it and stays unread. It only ever moves
 * forward, so two replicas answering two opens in either order agree.
 */

/**
 * Mark the conversation read for this person, up to the newest message that
 * has arrived. Idempotent; a conversation with no message has nothing to mark.
 * Only a person's open of the conversation calls this — never an agent run.
 */
export const markCommsConversationRead = async (
  prisma: PrismaClient,
  conversationId: string,
  userId: string,
): Promise<void> => {
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO user_read_states (scope_kind, scope_id, actor_id, last_read_at, updated_at)
    SELECT 'comms_conversation', ${conversationId}::uuid, ${userId}::uuid, max(created_at), CURRENT_TIMESTAMP
    FROM comms_messages
    WHERE conversation_id = ${conversationId}::uuid
    HAVING max(created_at) IS NOT NULL
    ON CONFLICT (scope_kind, scope_id, actor_id) DO UPDATE
      SET last_read_at = greatest(COALESCE(user_read_states.last_read_at, excluded.last_read_at), excluded.last_read_at),
        updated_at = CURRENT_TIMESTAMP
  `)
}

type UnreadRow = { conversation_id: string; unread: number }

/**
 * Each conversation's customer messages that arrived after this person's
 * marker — all of them where they have none — in one grouped read for a page
 * of rows. A message the customer unsent is nothing to read. A conversation
 * with none unread is absent.
 */
export const loadCommsUnreadCounts = async (
  prisma: PrismaClient,
  conversationIds: readonly string[],
  userId: string,
): Promise<Map<string, number>> => {
  if (conversationIds.length === 0) return new Map()
  const rows = await prisma.$queryRaw<UnreadRow[]>(Prisma.sql`
    SELECT message.conversation_id::text AS conversation_id, count(*)::int AS unread
    FROM comms_messages message
    LEFT JOIN user_read_states marker
      ON marker.scope_kind = 'comms_conversation' AND marker.scope_id = message.conversation_id AND marker.actor_id = ${userId}::uuid
    WHERE message.conversation_id = ANY(${[...conversationIds]}::uuid[])
      AND message.kind = 'inbound'
      AND message.provider_deleted_at IS NULL
      AND (marker.last_read_at IS NULL OR message.created_at > marker.last_read_at)
    GROUP BY message.conversation_id
  `)
  return new Map(rows.map((row) => [row.conversation_id, row.unread]))
}
