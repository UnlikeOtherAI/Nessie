import { Prisma, type PrismaClient } from '@prisma/client'
import { TicketWorkThreadEventSchema } from '@nessie/schemas'

type ThreadUnreadRow = { thread_id: string; unread_count: bigint | number }

// Internal kickoffs and tombstones cannot be read in a chat. Ticket work
// events are the system-role exception: these rows are rendered in the feed.
export const unreadMessagePredicate = (userId: string): Prisma.Sql => Prisma.sql`
  m.deleted_at IS NULL
  AND (m.role <> 'system' OR m.metadata->>'channelAccess' IN ('requested', 'requestClosed', 'granted')
    OR m.metadata->'ticketWorkEvent'->>'kind' IN (
    ${Prisma.join(TicketWorkThreadEventSchema.options.map((option) => option.shape.kind.value))}
  ))
  AND (manual_unread.scope_id IS NOT NULL OR (
    m.created_at > cm.created_at
    AND (m.user_id IS NULL OR m.user_id <> ${userId}::uuid)
    AND (
      COALESCE(mcrs.last_read_at, trs.last_read_at) IS NULL
      OR m.created_at > COALESCE(mcrs.last_read_at, trs.last_read_at)
      OR (m.created_at = mcrs.last_read_at AND m.root_message_id IS NOT NULL AND (
        mcrs.last_read_message_id = m.root_message_id
        OR m.id > mcrs.last_read_message_id
      ))
    )
  ))
`

export const messageReadStateJoins = (userId: string): Prisma.Sql => Prisma.sql`
  LEFT JOIN "user_read_states" manual_unread
    ON manual_unread.scope_kind = 'message_unread' AND manual_unread.actor_id = cm.id AND manual_unread.scope_id = m.id
  LEFT JOIN "user_read_states" trs
    ON trs.scope_kind = 'thread' AND trs.scope_id = m.thread_id AND trs.actor_id = ${userId}::uuid
  LEFT JOIN "user_read_states" mcrs
    ON mcrs.scope_kind = 'message_conversation' AND mcrs.actor_id = ${userId}::uuid
    AND mcrs.scope_id = COALESCE(m.root_message_id, m.id)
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
    JOIN "channel_members" cm ON cm.channel_id = t.channel_id AND cm.user_id = ${userId}::uuid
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
 * inside a conversation makes no mark anywhere a person looks. Only members accrue unread counts.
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
    JOIN "threads" t ON t.id = m.thread_id
    JOIN "channel_members" cm ON cm.channel_id = t.channel_id AND cm.user_id = ${userId}::uuid
    ${messageReadStateJoins(userId)}
    WHERE m.root_message_id IN (${Prisma.join(rootMessageIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND ${unreadMessagePredicate(userId)}
    GROUP BY m.root_message_id
  `)
  return new Map(rows.map((row) => [row.root_message_id, Number(row.unread_count)]))
}
