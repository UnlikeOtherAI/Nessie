import { Prisma, type PrismaClient } from '@prisma/client'
import { TicketWorkThreadEventSchema } from '@nessie/schemas'

type ThreadUnreadRow = { thread_id: string; unread_count: bigint | number }

// Internal kickoffs and tombstones cannot be read in a chat. Ticket work
// events are the system-role exception: these rows are rendered in the feed.
const unreadMessageEligibility = (userId: string): Prisma.Sql => Prisma.sql`
  m.deleted_at IS NULL
  AND (m.role <> 'system' OR m.metadata->'ticketWorkEvent'->>'kind' IN (
    ${Prisma.join(TicketWorkThreadEventSchema.options.map((option) => option.shape.kind.value))}
  ))
  AND (m.user_id IS NULL OR m.user_id <> ${userId}::uuid)
`

export const unreadMessagePredicate = (userId: string): Prisma.Sql => Prisma.sql`
  ${unreadMessageEligibility(userId)}
  AND (
    COALESCE(mcrs.last_read_at, trs.last_read_at) IS NULL
    OR m.created_at > COALESCE(mcrs.last_read_at, trs.last_read_at)
    OR (m.created_at = mcrs.last_read_at AND m.root_message_id IS NOT NULL AND (
      mcrs.last_read_message_id = m.root_message_id
      OR m.id > mcrs.last_read_message_id
    ))
  )
`

export const messageReadStateJoins = (userId: string): Prisma.Sql => Prisma.sql`
  LEFT JOIN "thread_read_states" trs
    ON trs.thread_id = m.thread_id AND trs.user_id = ${userId}::uuid
  LEFT JOIN "message_conversation_read_states" mcrs
    ON mcrs.user_id = ${userId}::uuid
    AND mcrs.root_message_id = COALESCE(m.root_message_id, m.id)
`

/**
 * Unread per thread, over whichever threads the caller's filter names.
 *
 * One statement of the rule, two ways in: by thread id (the channel list,
 * which already holds them) and by channel (one room's badge). A reply panel
 * is an exact conversation, not the container thread, so each message resolves
 * its root — a top-level post is its own root — and reads that root's cursor
 * first. The old container cursor remains a deployment-safe baseline for roots
 * that have not been opened since this more precise model shipped.
 */
const loadUnreadCounts = async (
  prisma: PrismaClient,
  threadFilter: Prisma.Sql,
  userId: string,
): Promise<Map<string, number>> => {
  const rows = await prisma.$queryRaw<ThreadUnreadRow[]>(Prisma.sql`
    WITH selected_threads AS MATERIALIZED (
      SELECT t.id, trs.last_read_at
      FROM "threads" t
      LEFT JOIN "thread_read_states" trs
        ON trs.thread_id = t.id AND trs.user_id = ${userId}::uuid
      WHERE ${threadFilter}
    ), unread AS (
      -- Unopened roots inherit the container watermark. Restrict the indexed
      -- message read before looking for a more precise root override.
      SELECT t.id AS thread_id, m.id
      FROM selected_threads t
      JOIN "messages" m ON m.thread_id = t.id
        AND m.created_at > COALESCE(t.last_read_at, '-infinity'::timestamp)
      LEFT JOIN "message_conversation_read_states" mcrs
        ON mcrs.user_id = ${userId}::uuid
        AND mcrs.root_message_id = COALESCE(m.root_message_id, m.id)
      WHERE mcrs.id IS NULL AND ${unreadMessageEligibility(userId)}
      UNION ALL
      -- An opened root has its own watermark, even when it is older than the
      -- container's. Drive these reads from its cursor, never from history.
      SELECT root.thread_id, candidate.id
      FROM "message_conversation_read_states" mcrs
      JOIN "messages" root ON root.id = mcrs.root_message_id
      JOIN selected_threads t ON t.id = root.thread_id
      JOIN LATERAL (
        SELECT m.id FROM "messages" m
        WHERE m.id = root.id AND m.created_at > mcrs.last_read_at
          AND ${unreadMessageEligibility(userId)}
        UNION ALL
        SELECT m.id FROM "messages" m
        WHERE m.root_message_id = root.id AND m.created_at >= mcrs.last_read_at
          AND (m.created_at > mcrs.last_read_at
            OR mcrs.last_read_message_id = root.id OR m.id > mcrs.last_read_message_id)
          AND ${unreadMessageEligibility(userId)}
      ) candidate ON TRUE
      WHERE mcrs.user_id = ${userId}::uuid
    )
    SELECT t.id AS thread_id, COUNT(unread.id) AS unread_count
    FROM selected_threads t LEFT JOIN unread ON unread.thread_id = t.id
    GROUP BY t.id
  `)

  return new Map(
    rows.map((row) => [
      row.thread_id,
      typeof row.unread_count === 'bigint'
        ? Number(row.unread_count)
        : row.unread_count,
    ]),
  )
}

export const loadUnreadCountsByThread = async (
  prisma: PrismaClient,
  threadIds: string[],
  userId: string,
): Promise<Map<string, number>> => {
  if (threadIds.length === 0) {
    return new Map()
  }
  return loadUnreadCounts(
    prisma,
    Prisma.sql`t.id IN (${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))})`,
    userId,
  )
}

/**
 * Everything unread in a channel, across every thread of it.
 *
 * A conversation is a thread in the room, so the sidebar's badge counts the
 * room and not only its General thread — otherwise a job an agent is doing
 * inside a conversation makes no mark anywhere a person looks. Thread
 * visibility *is* channel visibility (`buildViewerThreadWhere`), so a viewer
 * who can see the channel can see all of its threads and no further filter is
 * owed here.
 *
 * Shared with the channel list on purpose: the admin patches its cached list
 * in place from single-record responses, so a second rule here would blank a
 * badge the moment anyone renamed or joined a channel.
 */
export const loadChannelUnreadCount = async (
  prisma: PrismaClient,
  channelId: string,
  userId: string,
): Promise<number> => {
  const counts = await loadUnreadCounts(
    prisma,
    Prisma.sql`t.channel_id = ${channelId}::uuid`,
    userId,
  )
  let total = 0
  for (const count of counts.values()) total += count
  return total
}

/** Batch the page's root badges using the same cursor and message rules. */
export const loadUnreadReplyCounts = async (
  prisma: PrismaClient,
  rootMessageIds: string[],
  userId: string,
): Promise<Map<string, number>> => {
  if (rootMessageIds.length === 0) return new Map()
  const rows = await prisma.$queryRaw<Array<{ root_message_id: string; unread_count: bigint }>>(Prisma.sql`
    SELECT m.root_message_id, COUNT(m.id) AS unread_count
    FROM "messages" m
    ${messageReadStateJoins(userId)}
    WHERE m.root_message_id IN (${Prisma.join(rootMessageIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND ${unreadMessagePredicate(userId)}
    GROUP BY m.root_message_id
  `)
  return new Map(rows.map((row) => [row.root_message_id, Number(row.unread_count)]))
}
