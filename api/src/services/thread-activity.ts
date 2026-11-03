import { Prisma, type PrismaClient } from '@prisma/client'
import { buildAccessibleThreadWhere, DEFAULT_CONVERSATION_TITLE, type LivePersonDisplayResolver } from '@nessie/team-admin'
import { decodeKeysetCursor, encodeKeysetCursor, parseAgentId, parseChannelId, parseThreadId } from '@nessie/schemas'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { resolveDisclosureViewer, type DisclosureViewer } from '@nessie/runtime'

import { projectMessageAuthors } from './message-author-display.js'
import type { ThreadActivityRecord } from '../contracts/thread-activity.js'
import { evaluateMessageReadAccess } from './message-read-access.js'

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
/** Restricted messages whose disclosure grants are resolved at once. */
const DISCLOSURE_CONCURRENCY = 8

const activityMessageSelect = {
  id: true,
  content: true,
  createdAt: true,
  deletedAt: true,
  agentId: true,
  user: { select: { id: true } },
} satisfies Prisma.MessageSelect

type ActivityMessage = Prisma.MessageGetPayload<{ select: typeof activityMessageSelect }>

const toActivityMessage = (message: ActivityMessage) => ({
  id: message.id,
  content: message.deletedAt ? '' : message.content,
  createdAt: message.createdAt.toISOString(),
  agentId: message.agentId ? parseAgentId(message.agentId) : undefined,
  author: message.user
    ? {
        id: message.user.id,
        displayName: null,
      }
    : undefined,
})

type ActivityRow = {
  root_id: string
  latest_id: string
  latest_at: Date
  unread: boolean
  reply_count: bigint
  unread_total: bigint
}

const restrictedMessageSelect = {
  id: true,
  agentId: true,
  basisScopes: { select: { scopeType: true, scopeId: true } },
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
  thread: { select: { channelId: true } },
} satisfies Prisma.MessageSelect

type RestrictedMessage = Prisma.MessageGetPayload<{ select: typeof restrictedMessageSelect }>

/**
 * Which followed roots and replies this viewer may not read. Only a message
 * with a disclosure basis can be withheld (`evaluateMessageReadAccess`), so the
 * decision is made for those alone — every other message is readable — and
 * their grant lookups run concurrently rather than one per reply in turn.
 */
const loadWithheldMessageIds = async (
  prisma: PrismaClient,
  input: { organizationId: string; viewer: DisclosureViewer },
  restricted: RestrictedMessage[],
): Promise<string[]> => {
  const withheld: string[] = []
  for (let start = 0; start < restricted.length; start += DISCLOSURE_CONCURRENCY) {
    const batch = restricted.slice(start, start + DISCLOSURE_CONCURRENCY)
    const access = await Promise.all(batch.map((message) => evaluateMessageReadAccess(prisma, {
      channelId: message.thread.channelId,
      message,
      organizationId: input.organizationId,
      viewer: input.viewer,
    })))
    batch.forEach((message, index) => { if (!access[index]!.readable) withheld.push(message.id) })
  }
  return withheld
}

/**
 * One row per readable followed root that has a readable reply from somebody
 * else: that latest reply and whether it is past the person's read watermark.
 * Activity is somebody else's reply — an authored root or own reply creates a
 * follow but must not notify its author. The latest reply is one indexed probe
 * per root on `(root_message_id, created_at)`. Ids compare in "C" order, which
 * for a lowercase uuid is its byte order.
 */
const followedActivitySql = (input: { rootIds: string[]; userId: string; withheld: string[] }) => Prisma.sql`
  SELECT root.id AS root_id, latest.id AS latest_id, latest.created_at AS latest_at,
    (latest.created_at, latest.id::text COLLATE "C") > (
      COALESCE(conversation_read.last_read_at, thread_read.last_read_at, 'epoch'::timestamp),
      COALESCE(conversation_read.last_read_message_id::text, '') COLLATE "C"
    ) AS unread
  FROM messages root
  JOIN LATERAL (
    SELECT reply.id, reply.created_at FROM messages reply
    WHERE reply.root_message_id = root.id
      AND reply.deleted_at IS NULL AND reply.role <> 'system'
      AND reply.user_id IS DISTINCT FROM ${input.userId}::uuid
      AND NOT (reply.id = ANY(${input.withheld}::uuid[]))
    ORDER BY reply.created_at DESC, reply.id DESC
    LIMIT 1
  ) latest ON true
  LEFT JOIN message_conversation_read_states conversation_read
    ON conversation_read.root_message_id = root.id AND conversation_read.user_id = ${input.userId}::uuid
  LEFT JOIN thread_read_states thread_read
    ON thread_read.thread_id = root.thread_id AND thread_read.user_id = ${input.userId}::uuid
  WHERE root.id = ANY(${input.rootIds}::uuid[]) AND NOT (root.id = ANY(${input.withheld}::uuid[]))
`

/**
 * The Threads inbox is deliberately a separate, fail-closed read model. A
 * conversation row must be entitled at both the root and each reply; raw
 * materialised root counters would reveal withheld replies and are never used.
 *
 * Only the follow ids leave the database whole. Each followed root's latest
 * readable reply from somebody else, its read watermark and its unread flag are
 * one indexed probe per root in SQL, which also orders, pages and counts the
 * unread rows; message bodies are read for the page alone.
 */
export const listThreadActivity = async (
  prisma: PrismaClient,
  input: {
    personDisplays?: LivePersonDisplayResolver
    organizationId: string
    /** The selected team: followed replies in another team's rooms are not listed. */
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    userId: string
    cursor?: string
    limit?: number
    unreadOnly?: boolean
  },
): Promise<{
  data: { items: ThreadActivityRecord[]; unreadTotal: number }
  meta: { hasMore: boolean; nextCursor: string | null; prevCursor: string | null }
}> => {
  const empty = {
    data: { items: [], unreadTotal: 0 },
    meta: { hasMore: false, nextCursor: null, prevCursor: null },
  }
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT)
  const follows = await prisma.messageThreadFollow.findMany({
    where: {
      userId: input.userId,
      rootMessage: {
        rootMessageId: null,
        deletedAt: null,
        thread: buildAccessibleThreadWhere(input),
      },
    },
    select: { rootMessageId: true },
  })
  const rootIds = follows.map((follow) => follow.rootMessageId)
  if (rootIds.length === 0) return empty

  const restricted = await prisma.message.findMany({
    where: {
      basisScopes: { some: {} },
      OR: [
        { id: { in: rootIds } },
        { rootMessageId: { in: rootIds }, deletedAt: null, role: { not: 'system' } },
      ],
    },
    select: restrictedMessageSelect,
  })
  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    requiredScopes: restricted.flatMap((message) => message.basisScopes),
    teamId: input.teamId ?? null,
    uoaIdentity: input.uoaIdentity,
  })
  if (viewer.kind !== 'user') return empty
  const withheld = await loadWithheldMessageIds(prisma, { organizationId: input.organizationId, viewer }, restricted)
  const activity = followedActivitySql({ rootIds, userId: input.userId, withheld })

  const cursor = decodeKeysetCursor(input.cursor)
  // The reply count is the same disclosure-filtered set the row renders, so
  // the inbox cannot reveal that a withheld reply exists; it is counted for the
  // page's rows only.
  const rows = await prisma.$queryRaw<ActivityRow[]>(Prisma.sql`
    WITH activity AS (${activity}),
    page AS (
      SELECT root_id, latest_id, latest_at, unread,
        (SELECT COUNT(*) FROM activity WHERE unread) AS unread_total
      FROM activity
      WHERE ${input.unreadOnly ? Prisma.sql`unread` : Prisma.sql`true`}
        ${cursor ? Prisma.sql`AND (latest_at, latest_id::text COLLATE "C")
          < (${cursor.createdAt}, ${cursor.id}::text COLLATE "C")` : Prisma.empty}
      ORDER BY latest_at DESC, latest_id::text COLLATE "C" DESC
      LIMIT ${limit + 1}
    )
    SELECT page.*, (
      SELECT COUNT(*) FROM messages reply
      WHERE reply.root_message_id = page.root_id
        AND reply.deleted_at IS NULL AND reply.role <> 'system'
        AND NOT (reply.id = ANY(${withheld}::uuid[]))
    ) AS reply_count
    FROM page
    ORDER BY latest_at DESC, latest_id::text COLLATE "C" DESC
  `)
  // An empty page (a cursor past the end, or no unread rows) still owes the badge its total.
  const unreadTotal = rows.length > 0
    ? Number(rows[0]!.unread_total)
    : Number((await prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
      SELECT COUNT(*) AS total FROM (${activity}) activity WHERE unread
    `))[0]?.total ?? 0)
  const pageRows = rows.slice(0, limit)
  const hasMore = rows.length > limit

  const messages = await prisma.message.findMany({
    where: { id: { in: pageRows.flatMap((row) => [row.root_id, row.latest_id]) } },
    select: {
      ...activityMessageSelect,
      thread: {
        select: { id: true, agentId: true, title: true, channel: { select: { id: true, label: true } } },
      },
    },
  })
  const byId = new Map(messages.map((message) => [message.id, message]))
  const items = pageRows.flatMap((row): ThreadActivityRecord[] => {
    const root = byId.get(row.root_id)
    const latestReply = byId.get(row.latest_id)
    if (!root || !latestReply) return []
    return [{
      rootMessageId: root.id,
      threadId: parseThreadId(root.thread.id),
      // A conversation row is named by its thread; a General row has no title
      // of its own and keeps saying only where it is. An unnamed conversation
      // (`title IS NULL`, nothing said in it yet) is projected the same way the
      // conversation record projects it, so a row here and a card there cannot
      // disagree — and so null keeps meaning "a room", not "not named yet".
      threadTitle: root.thread.agentId
        ? root.thread.title?.trim() || DEFAULT_CONVERSATION_TITLE
        : null,
      threadAgentId: root.thread.agentId ? parseAgentId(root.thread.agentId) : null,
      channelId: parseChannelId(root.thread.channel.id),
      channelLabel: root.thread.channel.label,
      root: toActivityMessage(root),
      latestReply: toActivityMessage(latestReply),
      replyCount: Number(row.reply_count),
      unread: row.unread,
    }]
  })
  const hydrated = await projectMessageAuthors(prisma, items.flatMap(row => [row.root, row.latestReply]),
    input, input.personDisplays)
  const authored = new Map(hydrated.map(message => [message.id, message]))
  const sortKey = (row: ActivityRow) => ({ createdAt: row.latest_at, id: row.latest_id })
  const first = pageRows.at(0)
  const last = pageRows.at(-1)
  return {
    data: {
      items: items.map((record) => ({ ...record,
        root: authored.get(record.root.id) ?? record.root,
        latestReply: authored.get(record.latestReply.id) ?? record.latestReply })),
      unreadTotal,
    },
    meta: {
      hasMore,
      nextCursor: hasMore && last ? encodeKeysetCursor(sortKey(last)) : null,
      prevCursor: cursor && first ? encodeKeysetCursor(sortKey(first)) : null,
    },
  }
}
