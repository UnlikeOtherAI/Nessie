import { Prisma, type PrismaClient } from '@prisma/client'
import {
  buildAccessibleThreadWhere, DEFAULT_CONVERSATION_TITLE, resolveReadableMailboxIds, type LivePersonDisplayResolver,
} from '@nessie/team-admin'
import { automaticUnreadSql, messageReadStateJoins, unreadMessagePredicate } from '@nessie/team-admin/feed-visibility'
import { decodeKeysetCursor, encodeKeysetCursor, parseAgentId, parseChannelId, parseThreadId } from '@nessie/schemas'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

import { resolveAgentReadEntitlements, resolveDisclosureViewer, type DisclosureViewer } from '@nessie/runtime'

import { projectMessageAuthors } from './message-author-display.js'
import { requestAdmissionFactsOf } from './request-admission-cache.js'
import type { ThreadActivityRecord } from '../contracts/thread-activity.js'
import { acknowledgeUnreadMessages } from './bulk-message-read.js'
import { evaluateMessageReadAccess } from './message-read-access.js'

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
/** Restricted messages whose disclosure grants are resolved at once. */
const DISCLOSURE_CONCURRENCY = 8
const READ_ATTEMPTS = 2

export class ThreadActivityReadChangedError extends Error {}

const messageDisclosureSelect = {
  basisScopes: { select: { scopeType: true, scopeId: true } },
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
} satisfies Prisma.MessageSelect

const activityMessageSelect = {
  id: true,
  content: true,
  createdAt: true,
  deletedAt: true,
  agentId: true,
  user: { select: { id: true } },
  ...messageDisclosureSelect,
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
  ...messageDisclosureSelect,
  thread: { select: { channelId: true } },
} satisfies Prisma.MessageSelect

type RestrictedMessage = Prisma.MessageGetPayload<{ select: typeof restrictedMessageSelect }>

/**
 * Which followed roots and replies this viewer may not read. Only a message
 * with a disclosure basis can be withheld (`evaluateMessageReadAccess`), so the
 * decision is made for those alone â€” every other message is readable â€” and
 * their grant lookups run concurrently rather than one per reply in turn.
 */
const loadWithheldMessageIds = async (
  prisma: PrismaClient,
  input: { organizationId: string; sourceActor?: AuthorizedActionContext; viewer: DisclosureViewer },
  restricted: RestrictedMessage[],
): Promise<string[]> => {
  const withheld: string[] = []
  for (let start = 0; start < restricted.length; start += DISCLOSURE_CONCURRENCY) {
    const batch = restricted.slice(start, start + DISCLOSURE_CONCURRENCY)
    const access = await Promise.all(batch.map((message) => evaluateMessageReadAccess(prisma, {
      channelId: message.thread.channelId,
      message,
      organizationId: input.organizationId,
      sourceActor: input.sourceActor,
      viewer: input.viewer,
    })))
    batch.forEach((message, index) => { if (!access[index]!.readable) withheld.push(message.id) })
  }
  return withheld
}

/**
 * One row per readable followed root that has a readable reply from somebody
 * else: that latest reply and whether it is past the person's read watermark.
 * Activity is somebody else's reply â€” an authored root or own reply creates a
 * follow but must not notify its author. The latest reply is one indexed probe
 * per root on `(root_message_id, created_at)`. Ids compare in "C" order, which
 * for a lowercase uuid is its byte order.
 */
type DisclosureRead = { withheld: string[]; readableRestricted: string }

const approvedDisclosure = (message: RestrictedMessage) => ({
  id: message.id,
  agentId: message.agentId,
  channelId: message.thread.channelId,
  basis: Object.fromEntries(message.basisScopes.map(scope => [`${scope.scopeType}:${scope.scopeId}`, true])),
  sources: Object.fromEntries(message.disclosureSources.map(source =>
    [`${source.sourceChannelId}:${source.sourceAuthorUserId ?? ''}`, true])),
})

// A private reply arriving after preflight has never been authorized. Keep it
// out of the latest reply, unread total and reply count until a later read.
const readableMessageSql = (id: Prisma.Sql, input: DisclosureRead) => {
  const notWithheld = input.withheld.length > 0
    ? Prisma.sql`NOT (${id} = ANY(${input.withheld}::uuid[])) AND `
    : Prisma.empty
  if (input.readableRestricted === '[]') {
    return Prisma.sql`${notWithheld}NOT EXISTS (SELECT 1 FROM message_basis_scopes basis WHERE basis.message_id = ${id})`
  }
  return Prisma.sql`
    ${notWithheld}(NOT EXISTS (SELECT 1 FROM message_basis_scopes basis WHERE basis.message_id = ${id})
      OR EXISTS (
        SELECT 1 FROM messages checked JOIN threads container ON container.id = checked.thread_id
        WHERE checked.id = ${id} AND jsonb_build_object(
          'id', checked.id::text, 'agentId', checked.agent_id::text, 'channelId', container.channel_id::text,
          'basis', (SELECT COALESCE(jsonb_object_agg(scope_type || ':' || scope_id, true), '{}'::jsonb)
            FROM message_basis_scopes WHERE message_id = checked.id),
          'sources', (SELECT COALESCE(jsonb_object_agg(
            source_channel_id::text || ':' || COALESCE(source_author_user_id::text, ''), true), '{}'::jsonb)
            FROM message_disclosure_sources WHERE message_id = checked.id)
        ) IN (SELECT value FROM jsonb_array_elements(${input.readableRestricted}::jsonb))
      ))
  `
}

const followedActivitySql = (input: DisclosureRead & { rootIds: string[]; userId: string }) => Prisma.sql`
  SELECT root.id AS root_id, latest.id AS latest_id, latest.created_at AS latest_at,
    (EXISTS (
      SELECT 1 FROM message_unread_marks mark JOIN messages m ON mark.message_id = m.id
      WHERE mark.member_id = cm.id AND m.root_message_id = root.id AND m.deleted_at IS NULL
        AND ${readableMessageSql(Prisma.sql`m.id`, input)}
    ) OR cm.id IS NOT NULL AND latest.created_at > cm.created_at
      AND (latest.created_at, latest.id::text COLLATE "C") > (
      COALESCE(conversation_read.last_read_at, thread_read.last_read_at, 'epoch'::timestamp),
      COALESCE(conversation_read.last_read_message_id::text, '') COLLATE "C"
    )) AS unread
  FROM messages root
  JOIN threads t ON t.id = root.thread_id
  LEFT JOIN channel_members cm ON cm.channel_id = t.channel_id AND cm.user_id = ${input.userId}::uuid
  JOIN LATERAL (
    SELECT reply.id, reply.created_at FROM messages reply
    WHERE reply.root_message_id = root.id
      AND reply.deleted_at IS NULL AND reply.role <> 'system' AND ${automaticUnreadSql('reply')}
      AND reply.user_id IS DISTINCT FROM ${input.userId}::uuid
      AND ${readableMessageSql(Prisma.sql`reply.id`, input)}
    ORDER BY reply.created_at DESC, reply.id DESC
    LIMIT 1
  ) latest ON true
  LEFT JOIN message_conversation_read_states conversation_read
    ON conversation_read.root_message_id = root.id AND conversation_read.user_id = ${input.userId}::uuid
  LEFT JOIN thread_read_states thread_read
    ON thread_read.thread_id = root.thread_id AND thread_read.user_id = ${input.userId}::uuid
  WHERE root.id = ANY(${input.rootIds}::uuid[]) AND root.deleted_at IS NULL
    AND ${readableMessageSql(Prisma.sql`root.id`, input)}
`

type ActivityReader = {
  sourceActor?: AuthorizedActionContext
  organizationId: string
  teamId: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

const loadFollowedActivity = async (prisma: PrismaClient, input: ActivityReader) => {
  const admitted = requestAdmissionFactsOf(input.sourceActor)
  const viewerIsGuest = admitted && admitted.teamId === input.teamId && admitted.userId === input.userId
    ? admitted.isGuest
    : undefined
  const readableMailboxIds = await resolveReadableMailboxIds(prisma, {
    ...input,
    ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
  })
  const follows = await prisma.messageThreadFollow.findMany({
    where: {
      userId: input.userId,
      rootMessage: {
        rootMessageId: null,
        deletedAt: null,
        thread: buildAccessibleThreadWhere({
          ...input, readableMailboxIds,
          ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
        }),
      },
    },
    select: { rootMessageId: true },
  })
  const rootIds = follows.map((follow) => follow.rootMessageId)
  if (rootIds.length === 0) return null

  const [restricted, liveEntitlements] = await Promise.all([
    prisma.message.findMany({
      where: {
        basisScopes: { some: {} },
        OR: [
          { id: { in: rootIds } },
          { rootMessageId: { in: rootIds }, deletedAt: null, role: { not: 'system' } },
        ],
      },
      select: restrictedMessageSelect,
    }),
    // When `sourceActor` is present, `resolveDisclosureViewer` consumes its
    // live human authority directly; avoid 3 redundant org/user/member lookups.
    input.sourceActor ? Promise.resolve(undefined) : resolveAgentReadEntitlements(prisma, input),
  ])
  const authority = {
    ...(liveEntitlements ? { liveEntitlements } : {}),
    sourceActor: input.sourceActor, teamId: input.teamId, uoaIdentity: input.uoaIdentity,
    ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
  }
  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    ...authority,
    requiredScopes: restricted.flatMap((message) => message.basisScopes),
  })
  if (viewer.kind !== 'user') return null
  const withheld = new Set(await loadWithheldMessageIds(prisma,
    { organizationId: input.organizationId, sourceActor: input.sourceActor, viewer }, restricted))
  const readableRestricted = JSON.stringify(
    restricted.filter(message => !withheld.has(message.id)).map(approvedDisclosure))

  return { authority, readableMailboxIds, rootIds, viewer, withheld, readableRestricted, viewerIsGuest }
}

export const markThreadActivityRead = async (prisma: PrismaClient, input: ActivityReader): Promise<string[]> => {
  const followed = await loadFollowedActivity(prisma, input)
  if (!followed) return []
  const disclosure = { withheld: [...followed.withheld], readableRestricted: followed.readableRestricted }
  const activity = followedActivitySql({ rootIds: followed.rootIds, userId: input.userId, ...disclosure })
  return acknowledgeUnreadMessages(prisma, input.userId, Prisma.sql`
    SELECT m.id AS message_id, m.root_message_id AS root_id, m.created_at, t.id AS thread_id, cm.id AS member_id
    FROM (${activity}) activity
    JOIN message_thread_follows follow ON follow.root_message_id = activity.root_id
      AND follow.user_id = ${input.userId}::uuid
    JOIN messages m ON m.root_message_id = activity.root_id
    JOIN threads t ON t.id = m.thread_id
    JOIN channel_members cm ON cm.channel_id = t.channel_id AND cm.user_id = ${input.userId}::uuid
    ${messageReadStateJoins(input.userId)}
    WHERE activity.unread AND m.deleted_at IS NULL AND m.role <> 'system'
      AND (m.id = activity.latest_id OR ${unreadMessagePredicate(input.userId)})
      AND ${readableMessageSql(Prisma.sql`m.id`, disclosure)}
  `)
}

type ActivityRequest = ActivityReader & {
  personDisplays?: LivePersonDisplayResolver
  cursor?: string
  limit?: number
  unreadOnly?: boolean
}

export const listThreadActivity = (prisma: PrismaClient, input: ActivityRequest) =>
  readThreadActivity(prisma, input, 'page')

// Check the same newest unread pair as the one-row page. The badge has no
// use for message bodies, reply counts, display names or a pagination cursor.
export const countUnreadThreadActivity = async (prisma: PrismaClient, input: ActivityReader): Promise<number> =>
  (await readThreadActivity(prisma, { ...input, limit: 1, unreadOnly: true }, 'badge')).data.unreadTotal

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
const readThreadActivity = async (
  prisma: PrismaClient,
  input: ActivityRequest,
  mode: 'page' | 'badge',
): Promise<{
  data: { items: ThreadActivityRecord[]; unreadTotal: number }
  meta: { hasMore: boolean; nextCursor: string | null; prevCursor: string | null }
}> => {
  const empty = {
    data: { items: [], unreadTotal: 0 },
    meta: { hasMore: false, nextCursor: null, prevCursor: null },
  }
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT)
  const followed = await loadFollowedActivity(prisma, input)
  if (!followed) return empty
  const { authority, readableMailboxIds, rootIds, viewer, withheld, readableRestricted, viewerIsGuest } = followed

  const cursor = decodeKeysetCursor(input.cursor)
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
    const disclosure = { withheld: [...withheld], readableRestricted }
    const activity = followedActivitySql({ rootIds, userId: input.userId, ...disclosure })
    // The reply count is the same disclosure-filtered set the row renders, so
    // the inbox cannot reveal that a withheld reply exists; it is counted for the
    // page's rows only.
    const replyCount = mode === 'badge' ? Prisma.sql`0::bigint` : Prisma.sql`(
      SELECT COUNT(*) FROM messages reply
      WHERE reply.root_message_id = page.root_id
        AND reply.deleted_at IS NULL AND reply.role <> 'system' AND ${automaticUnreadSql('reply')}
        AND ${readableMessageSql(Prisma.sql`reply.id`, disclosure)}
    )`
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
        LIMIT ${mode === 'badge' ? 1 : limit + 1}
      )
      SELECT page.*, ${replyCount} AS reply_count
      FROM page
      ORDER BY latest_at DESC, latest_id::text COLLATE "C" DESC
    `)
    // An empty page (a cursor past the end, or no unread rows) still owes the badge its total,
    // except when the unfiltered `unreadOnly` query itself returned zero rows (total is 0).
    const unreadTotal = rows.length > 0
      ? Number(rows[0]!.unread_total)
      : (input.unreadOnly && !cursor)
        ? 0
        : Number((await prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
          SELECT COUNT(*) AS total FROM (${activity}) activity WHERE unread
        `))[0]?.total ?? 0)
    const pageRows = rows.slice(0, limit)
    const hasMore = rows.length > limit
    if (pageRows.length === 0) {
      return {
        data: { items: [], unreadTotal },
        meta: { hasMore: false, nextCursor: null, prevCursor: null },
      }
    }

    const ids = pageRows.flatMap(row => [row.root_id, row.latest_id])
    const where = {
      id: { in: ids }, deletedAt: null, thread: buildAccessibleThreadWhere({
        ...input, readableMailboxIds,
        ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
      }),
    }
    const messages = mode === 'badge' ? null : await prisma.message.findMany({
      where,
      select: {
        ...activityMessageSelect,
        thread: {
          select: { id: true, channelId: true, agentId: true, title: true,
            channel: { select: { id: true, label: true } } },
        },
      },
    })
    const checked = messages ?? await prisma.message.findMany({ where, select: restrictedMessageSelect })
    const privateMessages = checked.filter(message => message.basisScopes.length > 0)
    const currentViewer = privateMessages.length > 0
      ? await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
        ...authority, requiredScopes: privateMessages.flatMap(message => message.basisScopes),
      }) : viewer
    if (currentViewer.kind !== 'user') return empty
    const denied = await loadWithheldMessageIds(prisma,
      { organizationId: input.organizationId, sourceActor: input.sourceActor, viewer: currentViewer },
      privateMessages)
    const present = new Set(checked.map(message => message.id))
    const missing = ids.filter(id => !present.has(id))
    if (denied.length > 0 || missing.length > 0) {
      for (const id of [...denied, ...missing]) withheld.add(id)
      continue
    }
    if (!messages) return { ...empty, data: { items: [], unreadTotal } }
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
        // disagree â€” and so null keeps meaning "a room", not "not named yet".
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
  throw new ThreadActivityReadChangedError()
}
