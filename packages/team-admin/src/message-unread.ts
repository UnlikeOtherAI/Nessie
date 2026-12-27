import { Prisma, type PrismaClient } from '@prisma/client'

import { feedVisibleMessageSql } from './feed-visible-message.js'
import { roomCountedThreadSql } from './room-counted-thread.js'

type ThreadUnreadRow = { thread_id: string; unread_count: bigint | number }

// Keep progress visible in the feed. Only an explicit mark can make it unread.
// Include old status replies and ticket workspace events, never questions or document wakes.
export const automaticUnreadSql = (alias = 'm'): Prisma.Sql => {
  const m = Prisma.raw(alias)
  return Prisma.sql`NOT COALESCE((
    (${m}.role = 'assistant' AND (
      ${m}.metadata -> 'ticketWorkStarted' ->> 'taskId' IS NOT NULL
      OR ${m}.metadata -> 'ticketWorkNews' ->> 'event' IN ('stuck', 'finished', 'cancelled', 'merged')
    )) OR (${m}.role = 'system' AND ${m}.metadata -> 'ticketWorkEvent' ->> 'workId' IS NOT NULL)
  ), false)`
}

// Only what the feed draws can be unread (`feedVisibleMessageSql`); the rest
// is this person's read state.
export const unreadMessagePredicate = (userId: string): Prisma.Sql => Prisma.sql`
  ${feedVisibleMessageSql('m')}
  AND (manual_unread.message_id IS NOT NULL OR (
    ${automaticUnreadSql()} AND m.created_at > cm.created_at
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
  LEFT JOIN "message_unread_marks" manual_unread
    ON manual_unread.member_id = cm.id AND manual_unread.message_id = m.id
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
  // Bound the message scan per thread by the earliest possible unread cutoff
  // (min of thread_read_states and any message_conversation_read_states in that
  // thread, floored by channel_members.created_at) so Postgres uses the partial
  // (thread_id, created_at DESC, id DESC) index instead of scanning full history,
  // while unioning any explicit message_unread_marks rows.
  const rows = await prisma.$queryRaw<ThreadUnreadRow[]>(Prisma.sql`
    WITH user_mcrs AS (
      SELECT rm.thread_id, MIN(mcrs_min.last_read_at) AS min_read_at
      FROM "message_conversation_read_states" mcrs_min
      JOIN "messages" rm ON rm.id = mcrs_min.root_message_id
      WHERE mcrs_min.user_id = ${userId}::uuid
      GROUP BY rm.thread_id
    ),
    rooms AS (
      SELECT
        t.id AS thread_id,
        cm.id AS member_id,
        cm.created_at AS member_created_at,
        trs.last_read_at AS thread_last_read_at,
        GREATEST(
          cm.created_at,
          LEAST(
            COALESCE(trs.last_read_at, '-infinity'::timestamp),
            COALESCE(um.min_read_at, 'infinity'::timestamp)
          )
        ) AS min_read_at
      FROM "threads" t
      JOIN "channel_members" cm ON cm.channel_id = t.channel_id AND cm.user_id = ${userId}::uuid
      LEFT JOIN "thread_read_states" trs ON trs.thread_id = t.id AND trs.user_id = ${userId}::uuid
      LEFT JOIN user_mcrs um ON um.thread_id = t.id
      WHERE ${threadFilter}
    ),
    candidates AS (
      SELECT r.thread_id, m.id, m.created_at, m.user_id, m.root_message_id
      FROM rooms r
      JOIN "messages" m ON m.thread_id = r.thread_id
        AND ${feedVisibleMessageSql('m')}
        AND ${automaticUnreadSql()} AND m.created_at >= r.min_read_at
      UNION
      SELECT r.thread_id, m.id, m.created_at, m.user_id, m.root_message_id
      FROM rooms r
      JOIN "message_unread_marks" mum ON mum.member_id = r.member_id
      JOIN "messages" m ON m.id = mum.message_id
        AND m.thread_id = r.thread_id
        AND ${feedVisibleMessageSql('m')}
    )
    SELECT
      r.thread_id,
      COUNT(m.id) FILTER (WHERE
        manual_unread.message_id IS NOT NULL OR (
          m.created_at > r.member_created_at
          AND (m.user_id IS NULL OR m.user_id <> ${userId}::uuid)
          AND (
            COALESCE(mcrs.last_read_at, r.thread_last_read_at) IS NULL
            OR m.created_at > COALESCE(mcrs.last_read_at, r.thread_last_read_at)
            OR (m.created_at = mcrs.last_read_at AND m.root_message_id IS NOT NULL AND (
              mcrs.last_read_message_id = m.root_message_id
              OR m.id > mcrs.last_read_message_id
            ))
          )
        )
      ) AS unread_count
    FROM rooms r
    LEFT JOIN candidates m ON m.thread_id = r.thread_id
    LEFT JOIN "message_unread_marks" manual_unread
      ON manual_unread.member_id = r.member_id AND manual_unread.message_id = m.id
    LEFT JOIN "message_conversation_read_states" mcrs
      ON mcrs.user_id = ${userId}::uuid AND mcrs.root_message_id = COALESCE(m.root_message_id, m.id)
    GROUP BY r.thread_id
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
  options: { roomCountedOnly?: boolean } = {},
): Promise<Map<string, number>> => {
  if (threadIds.length === 0) {
    return new Map()
  }
  const baseFilter = Prisma.sql`t.id IN (${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))})`
  return loadUnreadCounts(
    prisma,
    options.roomCountedOnly ? Prisma.sql`${baseFilter} AND ${roomCountedThreadSql('t')}` : baseFilter,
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
  // The room's own total: an agent DM's workspace threads are left out
  // (`roomCountedThreadSql`), their news counts under its card instead.
  const counts = await loadUnreadCounts(
    prisma,
    Prisma.sql`t.channel_id = ${channelId}::uuid AND ${roomCountedThreadSql('t')}`,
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
