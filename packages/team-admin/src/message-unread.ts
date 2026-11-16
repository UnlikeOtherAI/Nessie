import { Prisma, type PrismaClient } from '@prisma/client'
import { TicketWorkThreadEventSchema } from '@nessie/schemas'

type ThreadUnreadRow = { thread_id: string; unread_count: bigint | number }

// Internal kickoffs and tombstones cannot be read in a chat. Ticket work
// events are the system-role exception: these rows are rendered in the feed.
export const unreadMessagePredicate = (userId: string): Prisma.Sql => Prisma.sql`
  m.deleted_at IS NULL
  AND (m.role <> 'system' OR m.metadata->'ticketWorkEvent'->>'kind' IN (
    ${Prisma.join(TicketWorkThreadEventSchema.options.map((option) => option.shape.kind.value))}
  ))
  AND (m.user_id IS NULL OR m.user_id <> ${userId}::uuid)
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
    SELECT
      t.id AS thread_id,
      COUNT(m.id) FILTER (WHERE ${unreadMessagePredicate(userId)}) AS unread_count
    FROM "threads" t
    LEFT JOIN "messages" m ON m.thread_id = t.id
    ${messageReadStateJoins(userId)}
    WHERE ${threadFilter}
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

/**
 * The reply threads, among these threads, that still hold something unread
 * for this person: what a room-wide acknowledgement has left to visit once
 * the threads' own roots are read. Newest unread reply first, so a bounded
 * call reaches the conversations a person most recently missed.
 *
 * The same cursor rule as every count, so a room whose badge is clear asks
 * for nothing here, and nothing is said about who may read a reply: each
 * thread is still acknowledged through `markThreadRead`, which refuses a root
 * or a reply the reader may not read.
 */
export const loadRootsWithUnreadReplies = async (
  prisma: PrismaClient,
  threadIds: string[],
  userId: string,
  limit: number,
): Promise<Array<{ rootMessageId: string; threadId: string }>> => {
  if (threadIds.length === 0 || limit <= 0) return []
  const rows = await prisma.$queryRaw<Array<{ root_message_id: string; thread_id: string }>>(Prisma.sql`
    SELECT m.root_message_id, m.thread_id
    FROM "messages" m
    ${messageReadStateJoins(userId)}
    WHERE m.thread_id IN (${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))})
      AND m.root_message_id IS NOT NULL
      AND ${unreadMessagePredicate(userId)}
    GROUP BY m.root_message_id, m.thread_id
    ORDER BY MAX(m.created_at) DESC, m.root_message_id
    LIMIT ${limit}
  `)
  return rows.map((row) => ({ rootMessageId: row.root_message_id, threadId: row.thread_id }))
}
