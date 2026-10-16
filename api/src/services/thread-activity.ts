import { Prisma, type PrismaClient } from '@prisma/client'
import { buildAccessibleThreadWhere, DEFAULT_CONVERSATION_TITLE, messageInclude } from '@nessie/team-admin'
import { decodeKeysetCursor, encodeKeysetCursor, parseAgentId, parseChannelId, parseThreadId } from '@nessie/schemas'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { REPLY_PARTICIPANT_LIMIT } from '@nessie/runtime'

import type { ThreadActivityRecord } from '../contracts/thread-activity.js'
import { resolveMessageDisclosureReadModel } from './message-disclosure-read-model.js'
import { loadAttachmentCounts, projectMessageRecords, soleReaderChannelSelect } from './message-record-projection.js'

export type ThreadActivityInput = {
  organizationId: string
  teamId: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
  cursor?: string
  limit?: number
  unreadOnly?: boolean
}

type ActivityRow = {
  root_id: string | null
  latest_id: string
  latest_at: Date
  reply_count: bigint
  last_reply_at: Date
  unread: boolean
  unread_count: bigint
  unread_total: bigint
}

/** Only entitled root ids before pagination; descriptors and rich rows load after LIMIT. */
const prepareActivity = async (prisma: PrismaClient, input: ThreadActivityInput) => {
  const follows = await prisma.messageThreadFollow.findMany({
    where: { userId: input.userId, rootMessage: {
      rootMessageId: null, deletedAt: null, role: { not: 'system' }, thread: buildAccessibleThreadWhere(input),
    } },
    select: { rootMessageId: true },
  })
  const roots = follows.map((follow) => follow.rootMessageId)
  if (roots.length === 0) return null
  const scope = Prisma.sql`(m.id = ANY(${roots}::uuid[]) OR m.root_message_id = ANY(${roots}::uuid[]))
    AND m.deleted_at IS NULL AND m.role <> 'system'`
  const disclosure = await resolveMessageDisclosureReadModel(prisma, { ...input, scope })
  // Only structural identifiers/timestamps reach the aggregate. Exact unread
  // totals require visiting readable activity; rich bodies are loaded after LIMIT.
  const cte = Prisma.sql`
    WITH readable_messages AS MATERIALIZED (
      SELECT m.id, m.root_message_id, m.thread_id, m.created_at, m.user_id
      FROM messages m WHERE ${scope} AND ${disclosure.readable}
    ), reply_stats AS (
      SELECT m.root_message_id, COUNT(*) AS reply_count, MAX(m.created_at) AS last_reply_at,
        COUNT(*) FILTER (WHERE m.user_id IS DISTINCT FROM ${input.userId}::uuid
          AND (m.created_at, m.id::text) >
            (COALESCE(rs.last_read_at, legacy.last_read_at, '1970-01-01'::timestamp),
              COALESCE(rs.last_read_message_id::text, ''))) AS unread_count
      FROM readable_messages m JOIN readable_messages root ON root.id = m.root_message_id
      LEFT JOIN message_conversation_read_states rs
        ON rs.root_message_id = m.root_message_id AND rs.user_id = ${input.userId}::uuid
      LEFT JOIN thread_read_states legacy
        ON legacy.thread_id = m.thread_id AND legacy.user_id = ${input.userId}::uuid
      GROUP BY m.root_message_id
    ), latest_external AS (
      SELECT DISTINCT ON (m.root_message_id) m.root_message_id, m.id, m.created_at, m.thread_id
      FROM readable_messages m WHERE m.root_message_id IS NOT NULL
        AND m.user_id IS DISTINCT FROM ${input.userId}::uuid
      ORDER BY m.root_message_id, m.created_at DESC, m.id DESC
    ), activity AS (
      SELECT latest.root_message_id AS root_id, latest.id AS latest_id, latest.created_at AS latest_at,
        stats.reply_count, stats.last_reply_at, stats.unread_count,
        (latest.created_at, latest.id::text) >
          (COALESCE(rs.last_read_at, legacy.last_read_at, '1970-01-01'::timestamp),
            COALESCE(rs.last_read_message_id::text, '')) AS unread
      FROM latest_external latest JOIN reply_stats stats ON stats.root_message_id = latest.root_message_id
      LEFT JOIN message_conversation_read_states rs
        ON rs.root_message_id = latest.root_message_id AND rs.user_id = ${input.userId}::uuid
      LEFT JOIN thread_read_states legacy
        ON legacy.thread_id = latest.thread_id AND legacy.user_id = ${input.userId}::uuid
    )`
  return { disclosure, cte }
}

export const summarizeThreadActivity = async (prisma: PrismaClient, input: ThreadActivityInput) => {
  const prepared = await prepareActivity(prisma, input)
  if (!prepared) return { unreadTotal: 0 }
  const [summary] = await prisma.$queryRaw<Array<{ unread_total: bigint }>>(Prisma.sql`
    ${prepared.cte} SELECT COUNT(*) FILTER (WHERE unread) AS unread_total FROM activity
  `)
  return { unreadTotal: Number(summary?.unread_total ?? 0) }
}

/** Page first, then hydrate the root, three previews and a distinct latest external reply if needed. */
export const listThreadActivity = async (prisma: PrismaClient, input: ThreadActivityInput) => {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)
  const empty = { data: { items: [] as ThreadActivityRecord[], unreadTotal: 0 },
    meta: { hasMore: false, nextCursor: null as string | null, prevCursor: null as string | null } }
  const prepared = await prepareActivity(prisma, input)
  if (!prepared) return empty
  const cursor = decodeKeysetCursor(input.cursor)
  const rows = await prisma.$queryRaw<ActivityRow[]>(Prisma.sql`
    ${prepared.cte}, totals AS (SELECT COUNT(*) FILTER (WHERE unread) AS unread_total FROM activity)
    SELECT page.*, totals.unread_total FROM totals LEFT JOIN LATERAL (
      SELECT * FROM activity WHERE TRUE ${input.unreadOnly ? Prisma.sql`AND unread` : Prisma.empty}
        ${cursor ? Prisma.sql`AND (latest_at, latest_id) < (${cursor.createdAt}, ${cursor.id}::uuid)` : Prisma.empty}
      ORDER BY latest_at DESC, latest_id DESC LIMIT ${limit + 1}
    ) page ON TRUE
    ORDER BY page.latest_at DESC, page.latest_id DESC
  `)
  const eligible = rows.filter((row) => row.root_id !== null)
  const page = eligible.slice(0, limit)
  const unreadTotal = Number(rows[0]?.unread_total ?? 0)
  if (page.length === 0) return { ...empty, data: { items: [], unreadTotal } }
  // The per-root limit is applied after disclosure. Hidden recent replies can
  // never crowd out readable previews, change ordering or erase continuation.
  type PreviewRow = { root_id: string; ids: string[]; participants: string[] }
  const previewRows = await prisma.$queryRaw<PreviewRow[]>(Prisma.sql`
    SELECT roots.id AS root_id, ARRAY(
      SELECT m.id FROM messages m WHERE m.root_message_id = roots.id
        AND m.deleted_at IS NULL AND m.role <> 'system' AND ${prepared.disclosure.readable}
      ORDER BY m.created_at DESC, m.id DESC LIMIT 3
    ) AS ids, ARRAY(
      SELECT COALESCE(m.user_id, m.agent_id) FROM messages m WHERE m.root_message_id = roots.id
        AND m.deleted_at IS NULL AND m.role <> 'system' AND ${prepared.disclosure.readable}
        AND COALESCE(m.user_id, m.agent_id) IS NOT NULL
      GROUP BY COALESCE(m.user_id, m.agent_id)
      ORDER BY MIN(m.created_at), COALESCE(m.user_id, m.agent_id) LIMIT ${REPLY_PARTICIPANT_LIMIT}
    ) AS participants
    FROM messages roots WHERE roots.id IN (${Prisma.join(page.map((row) => Prisma.sql`${row.root_id}::uuid`))})
  `)
  const previewIds = new Map(previewRows.map((row) => [row.root_id, row.ids]))
  const participants = new Map(previewRows.map((row) => [row.root_id, row.participants]))
  const messageIds = [...new Set(page.flatMap((row) =>
    [row.root_id!, row.latest_id, ...(previewIds.get(row.root_id!) ?? [])]))]
  const messages = await prisma.message.findMany({ where: { id: { in: messageIds } }, include: {
    ...messageInclude,
    thread: { select: { id: true, agentId: true, title: true,
      channel: { select: { ...soleReaderChannelSelect, label: true } },
    } },
  } })
  const counts = await loadAttachmentCounts(prisma, messageIds)
  const projected = new Map<string, Awaited<ReturnType<typeof projectMessageRecords>>[number]>()
  const channelsByThreadId = new Map(messages.map((message) => [message.thread.id, message.thread.channel]))
  for (const message of await projectMessageRecords(prisma, messages, {
    ...input, channel: null, channelsByThreadId, viewer: prepared.disclosure.viewer, attachmentCounts: counts,
  })) projected.set(message.id, message)
  const roots = new Map(messages.filter((message) => message.rootMessageId === null).map((root) => [root.id, root]))
  const items: ThreadActivityRecord[] = []
  for (const row of page) {
    const descriptor = roots.get(row.root_id!)!
    const root = projected.get(row.root_id!)
    const latestReply = projected.get(row.latest_id)
    if (!root || root.restricted || root.deletedAt
      || !latestReply || latestReply.restricted || latestReply.deletedAt) continue
    const thread = descriptor.thread
    items.push({
      rootMessageId: root.id, threadId: parseThreadId(thread.id),
      threadTitle: thread.agentId ? thread.title?.trim() || DEFAULT_CONVERSATION_TITLE : null,
      threadAgentId: thread.agentId ? parseAgentId(thread.agentId) : null,
      channelId: parseChannelId(thread.channel.id), channelLabel: thread.channel.label,
      root: { ...root, replyCount: Number(row.reply_count), lastReplyAt: row.last_reply_at.toISOString(),
        unreadReplyCount: Number(row.unread_count), replyParticipantIds: participants.get(root.id) ?? [] },
      recentReplies: (previewIds.get(root.id) ?? []).slice().reverse()
        .flatMap((id) => { const message = projected.get(id); return message && !message.restricted ? [message] : [] }),
      latestReply,
      replyCount: Number(row.reply_count), unread: row.unread,
    })
  }
  const last = page.at(-1)!
  const first = page[0]!
  const hasMore = eligible.length > limit
  const encode = (row: ActivityRow) => encodeKeysetCursor({ createdAt: row.latest_at, id: row.latest_id })
  return { data: { items, unreadTotal }, meta: {
    hasMore, nextCursor: hasMore ? encode(last) : null, prevCursor: cursor ? encode(first) : null,
  } }
}
