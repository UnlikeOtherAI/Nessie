import { Prisma, type PrismaClient } from '@prisma/client'

/**
 * Acknowledgements and personal unread marks change in one statement. The
 * candidate query supplies only unread messages in the requested scope, so
 * posts arriving after the statement's snapshot remain unread.
 */
export const acknowledgeUnreadMessages = async (
  prisma: PrismaClient,
  userId: string,
  candidates: Prisma.Sql,
): Promise<string[]> => {
  const rows = await prisma.$queryRaw<Array<{ thread_id: string }>>(Prisma.sql`
    WITH unread AS MATERIALIZED (${candidates}),
    clear_marks AS (
      DELETE FROM user_read_states mark USING unread
      WHERE mark.scope_kind = 'message_unread'
        AND mark.actor_id = unread.member_id AND mark.scope_id = unread.message_id
    ),
    newest AS (
      SELECT DISTINCT ON (root_id) root_id, message_id, created_at, thread_id
      FROM unread
      ORDER BY root_id, created_at DESC, (message_id <> root_id) DESC, message_id DESC
    ),
    acknowledge AS (
      INSERT INTO user_read_states AS state (
        scope_kind, scope_id, actor_id, last_read_at, last_read_message_id, created_at, updated_at
      )
      SELECT 'message_conversation', newest.root_id, ${userId}::uuid,
        GREATEST(newest.created_at, legacy.last_read_at),
        CASE WHEN legacy.last_read_at > newest.created_at
          OR (legacy.last_read_at = newest.created_at AND newest.message_id = newest.root_id)
          THEN NULL ELSE newest.message_id END,
        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      FROM newest
      LEFT JOIN user_read_states legacy ON legacy.scope_kind = 'thread'
        AND legacy.scope_id = newest.thread_id AND legacy.actor_id = ${userId}::uuid
      ORDER BY newest.root_id
      ON CONFLICT (scope_kind, scope_id, actor_id) DO UPDATE
      SET last_read_at = EXCLUDED.last_read_at,
        last_read_message_id = EXCLUDED.last_read_message_id,
        updated_at = CURRENT_TIMESTAMP
      WHERE state.last_read_at IS NULL
        OR EXCLUDED.last_read_at > state.last_read_at
        OR (EXCLUDED.last_read_at = state.last_read_at
          AND EXCLUDED.last_read_message_id <> EXCLUDED.scope_id
          AND (state.last_read_message_id IS NULL
            OR state.last_read_message_id = state.scope_id
            OR EXCLUDED.last_read_message_id > state.last_read_message_id))
    )
    SELECT DISTINCT thread_id FROM unread
  `)
  return rows.map(({ thread_id }) => thread_id)
}
