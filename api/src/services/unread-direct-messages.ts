import { Prisma, type PrismaClient } from '@prisma/client'
import {
  buildChannelMessagePath,
  ChannelsInboxUnreadResponseSchema,
  parseChannelId,
  UnreadDirectMessageRecordSchema,
  type ChannelsInboxMarkReadInput,
  type ChannelsInboxUnreadResponse,
  type UnreadDirectMessageRecord,
} from '@nessie/schemas'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { z } from 'zod'

import { resolveDisclosureViewer } from '@nessie/runtime'
import {
  loadUnreadCountsByThread,
  resolveDmUserId,
  type LivePersonDisplayResolver,
} from '@nessie/team-admin'
import {
  automaticUnreadSql, feedVisibleMessageSql, loadRoomCountedThreadIds, messageReadStateJoins,
  roomCountedThreadSql, unreadMessagePredicate,
} from '@nessie/team-admin/feed-visibility'
import { requestAdmissionFactsOf } from './request-admission-cache.js'

import { acknowledgeUnreadMessages } from './bulk-message-read.js'
import { buildChannelListWhere } from './channels.js'
import { evaluateMessageReadAccess } from './message-read-access.js'
import { listReadableChannelThreadIds } from './message-read-state.js'
import { countUnreadThreadActivity, markThreadActivityRead } from './thread-activity.js'

type UnreadMessageRow = {
  message_id: string
  thread_id: string
  unread_count: bigint
}

const UnreadMessageRecordSchema = UnreadDirectMessageRecordSchema.extend({
  href: z.string().startsWith('/channels/'),
  threadId: z.string().uuid().optional(),
})
export const UnreadMessagesResponseSchema = z.object({ items: z.array(UnreadMessageRecordSchema) })
type UnreadMessageRecord = z.infer<typeof UnreadMessageRecordSchema>

type UnreadMessageViewer = {
  organizationId: string
  sourceActor?: AuthorizedActionContext
  teamId: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

const previewMessageInclude = {
  basisScopes: { select: { scopeId: true, scopeType: true } },
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
} satisfies Prisma.MessageInclude

/**
 * The message a person opens and the count beside it must use the same
 * cursors. Group by thread, then use its keyset index to break ties only
 * at the newest unread timestamp. A read message at that instant must not
 * displace an unread one. Only ids and counts cross the database boundary.
 */
const loadUnreadPreviews = async (
  prisma: PrismaClient,
  threadIds: string[],
  userId: string,
): Promise<Map<string, UnreadMessageRow>> => {
  if (!threadIds.length) return new Map()
  const rows = await prisma.$queryRaw<UnreadMessageRow[]>(Prisma.sql`
    WITH user_mcrs AS (
      SELECT rm.thread_id, MIN(mcrs_min.last_read_at) AS min_read_at
      FROM message_conversation_read_states mcrs_min
      JOIN messages rm ON rm.id = mcrs_min.root_message_id
      WHERE mcrs_min.user_id = ${userId}::uuid
      GROUP BY rm.thread_id
    ), rooms AS (
      SELECT t.id AS thread_id, cm.id, cm.created_at, trs.last_read_at AS thread_last_read_at,
        GREATEST(cm.created_at, LEAST(COALESCE(trs.last_read_at, '-infinity'::timestamp),
          COALESCE(um.min_read_at, 'infinity'::timestamp))) AS min_read_at
      FROM threads t
      JOIN channel_members cm ON cm.channel_id = t.channel_id AND cm.user_id = ${userId}::uuid
      LEFT JOIN thread_read_states trs ON trs.thread_id = t.id AND trs.user_id = ${userId}::uuid
      LEFT JOIN user_mcrs um ON um.thread_id = t.id
      WHERE t.id IN (${Prisma.join(threadIds.map((id) => Prisma.sql`${id}::uuid`))}) AND ${roomCountedThreadSql('t')}
    ), candidates AS (
      SELECT r.thread_id, m.id, m.created_at, m.user_id, m.root_message_id
      FROM rooms r JOIN messages m ON m.thread_id = r.thread_id AND ${feedVisibleMessageSql('m')}
        AND ${automaticUnreadSql()} AND m.created_at >= r.min_read_at
      UNION
      SELECT r.thread_id, m.id, m.created_at, m.user_id, m.root_message_id
      FROM rooms r JOIN message_unread_marks mum ON mum.member_id = r.id
      JOIN messages m ON m.id = mum.message_id AND m.thread_id = r.thread_id AND ${feedVisibleMessageSql('m')}
    ), unread_rows AS (
      SELECT r.thread_id, m.id, m.created_at
      FROM rooms r JOIN candidates m ON m.thread_id = r.thread_id
      LEFT JOIN message_unread_marks manual_unread ON manual_unread.member_id = r.id AND manual_unread.message_id = m.id
      LEFT JOIN message_conversation_read_states mcrs ON mcrs.user_id = ${userId}::uuid AND mcrs.root_message_id = COALESCE(m.root_message_id, m.id)
      WHERE manual_unread.message_id IS NOT NULL OR (
        m.created_at > r.created_at AND (m.user_id IS NULL OR m.user_id <> ${userId}::uuid)
        AND (COALESCE(mcrs.last_read_at, r.thread_last_read_at) IS NULL
          OR m.created_at > COALESCE(mcrs.last_read_at, r.thread_last_read_at)
          OR (m.created_at = mcrs.last_read_at AND m.root_message_id IS NOT NULL AND (
            mcrs.last_read_message_id = m.root_message_id OR m.id > mcrs.last_read_message_id)))
      )
    ), unread AS (
      SELECT m.thread_id, COUNT(*) AS unread_count, MAX(m.created_at) AS newest_at
      FROM unread_rows m GROUP BY m.thread_id
    )
    SELECT u.thread_id, latest.id AS message_id, u.unread_count
    FROM unread u
    JOIN LATERAL (
      SELECT m.id FROM unread_rows m
      WHERE m.thread_id = u.thread_id AND m.created_at = u.newest_at
      ORDER BY m.id DESC LIMIT 1
    ) latest ON true
  `)
  return new Map(rows.map(row => [row.thread_id, row]))
}

/**
 * Use the channel list's team and visibility filters and the same unread
 * cursors. The older DM endpoint still previews General only. Inside one
 * room, each readable thread with unread messages gets its own doorway.
 */
const listUnreadChannels = async (
  prisma: PrismaClient,
  input: UnreadMessageViewer,
  directOnly: boolean,
  channelId?: string,
) => {
  const admitted = requestAdmissionFactsOf(input.sourceActor)
  const viewerIsGuest = admitted && admitted.teamId === input.teamId && admitted.userId === input.userId
    ? admitted.isGuest
    : undefined
  const channels = await prisma.channel.findMany({
    where: {
      AND: [buildChannelListWhere(input.userId, input.organizationId, {
        selectedTeamId: input.teamId,
        ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
      })],
      members: { some: { userId: input.userId } },
      ...(directOnly ? { type: 'dm' as const } : {}),
      ...(channelId ? { id: channelId } : {}),
    },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      label: true,
      type: true,
      dmKey: true,
      systemChannelType: true,
      projectId: true,
      project: {
        select: {
          id: true,
          name: true,
          avatarEmoji: true,
          avatarAttachmentId: true,
          channelRoot: true,
          deletedAt: true,
        },
      },
      threads: { orderBy: { createdAt: 'asc' }, select: { agentId: true, id: true } },
    },
  })
  const candidateThreadIds = channelId && channels.length > 0
    ? await listReadableChannelThreadIds(prisma, channelId, input) ?? []
    : channels.flatMap((channel) => channel.threads.map((thread) => thread.id))
  const unreadByThread = await loadUnreadPreviews(prisma, candidateThreadIds, input.userId)
  return channels.flatMap((channel) => {
    const dmUserId = resolveDmUserId(channel, input.userId)
    const defaultThreadId = channel.threads.find((thread) => !thread.agentId)?.id
    const unreadThreads = channel.threads.flatMap(({ id }) => {
      const row = unreadByThread.get(id)
      return row ? [{ id, count: Number(row.unread_count), messageId: row.message_id }] : []
    })
    const meta = { type: channel.type, projectId: channel.projectId, project: channel.project }
    if (channelId) return unreadThreads.map(({ messageId, count }) => ({
      dmUserId, id: channel.id, label: channel.label, meta, previewIds: [messageId], unreadCount: count,
    }))
    const previewIds = unreadThreads.flatMap(thread =>
      !directOnly || thread.id === defaultThreadId ? [thread.messageId] : [])
    const unreadCount = unreadThreads.reduce((total, thread) => total + thread.count, 0)
    return previewIds.length > 0
      ? [{ dmUserId, id: channel.id, label: channel.label, meta, previewIds, unreadCount }]
      : []
  })
}

type ChannelInboxMeta = {
  type: string
  projectId: string | null
  project: {
    id: string
    name: string
    avatarEmoji: string | null
    avatarAttachmentId: string | null
    channelRoot: boolean
    deletedAt: Date | null
  } | null
}

const listUnreadMessagesWithMeta = async (
  prisma: PrismaClient,
  input: UnreadMessageViewer,
  directOnly: boolean,
  channelId?: string,
  personDisplays?: LivePersonDisplayResolver,
): Promise<{ records: UnreadMessageRecord[]; metaById: Map<string, ChannelInboxMeta> }> => {
  const unreadChannels = await listUnreadChannels(prisma, input, directOnly, channelId)
  const metaById = new Map(unreadChannels.map((channel) => [channel.id, channel.meta]))
  if (!unreadChannels.length) return { records: [], metaById }

  const dmUserIds = [...new Set(unreadChannels.flatMap((channel) => (channel.dmUserId ? [channel.dmUserId] : [])))]
  const [messages, dmPeople] = await Promise.all([
    prisma.message.findMany({
      where: { id: { in: unreadChannels.flatMap(channel => channel.previewIds) } },
      select: {
        id: true,
        threadId: true,
        rootMessageId: true,
        content: true,
        createdAt: true,
        deletedAt: true,
        agentId: true,
        ...previewMessageInclude,
      },
    }),
    dmUserIds.length > 0 && personDisplays
      ? personDisplays.resolve(prisma, {
          organizationId: input.organizationId,
          teamId: input.teamId,
          userIds: dmUserIds,
          identity: input.uoaIdentity,
          ...(requestAdmissionFactsOf(input.sourceActor)?.organizationId === input.organizationId
            ? { externalOrgId: requestAdmissionFactsOf(input.sourceActor)!.externalOrgId }
            : {}),
        })
      : Promise.resolve([]),
  ])
  const dmNameByUserId = new Map(dmPeople.map((person) => [person.userId, person.displayName?.trim() || null]))
  const messagesById = new Map(messages.map((message) => [message.id, message]))
  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    requiredScopes: messages.flatMap((message) => message.basisScopes),
    sourceActor: input.sourceActor,
    teamId: input.teamId ?? null,
    uoaIdentity: input.uoaIdentity,
  })

  const items = await Promise.all(
    unreadChannels.map(async (channel) => {
      let message: (typeof messages)[number] | undefined
      for (const id of channel.previewIds) {
        const candidate = messagesById.get(id)
        if (candidate && (!message || candidate.createdAt > message.createdAt
          || (candidate.createdAt.getTime() === message.createdAt.getTime() && candidate.id > message.id))) {
          message = candidate
        }
      }
      if (!message) return null

      const access = await evaluateMessageReadAccess(prisma, {
        channelId: channel.id,
        message,
        organizationId: input.organizationId,
        sourceActor: input.sourceActor,
        viewer,
      })
      const record = {
        channelId: parseChannelId(channel.id),
        channelLabel: (channel.dmUserId ? dmNameByUserId.get(channel.dmUserId) : null) || channel.label,
        href: !access.readable
          ? `/channels/${channel.id}`
          : unreadMessageHref(channel.id, message),
        latestMessage: {
          content: access.readable && !message.deletedAt ? message.content : '',
          createdAt: message.createdAt.toISOString(),
          ...(message.deletedAt ? { deleted: true as const } : {}),
          ...(!access.readable ? { restricted: true as const } : {}),
        },
        ...(channelId && access.readable && { threadId: message.threadId }),
        unreadCount: channel.unreadCount,
      }
      return {
        record: UnreadMessageRecordSchema.parse(record),
        sortAt: message.createdAt,
      }
    }),
  )

  const records = items
    .filter((item): item is { record: UnreadMessageRecord; sortAt: Date } => item !== null)
    .sort((left, right) => right.sortAt.getTime() - left.sortAt.getTime())
    .map((item) => item.record)
  if (!channelId) return { records, metaById }

  // Withheld previews share the room destination. Keep one room-level row
  // without exposing the identities or number of the withheld threads.
  const restricted = records.filter((record) => record.latestMessage.restricted)
  const latestRestricted = restricted[0]
  if (!latestRestricted) return { records, metaById }
  const unreadCount = restricted.reduce((total, record) => total + record.unreadCount, 0)
  return {
    records: records.flatMap((record) => {
      if (record === latestRestricted) return [{ ...record, unreadCount }]
      return record.latestMessage.restricted ? [] : [record]
    }),
    metaById,
  }
}

const listUnreadMessages = async (
  prisma: PrismaClient,
  input: UnreadMessageViewer,
  directOnly: boolean,
  channelId?: string,
  personDisplays?: LivePersonDisplayResolver,
): Promise<UnreadMessageRecord[]> =>
  (await listUnreadMessagesWithMeta(prisma, input, directOnly, channelId, personDisplays)).records

const unreadMessageHref = (
  channelId: string,
  message: { id: string; rootMessageId: string | null; threadId: string },
): string => {
  const path = message.rootMessageId
    ? buildChannelMessagePath({ channelId, messageId: message.id, rootMessageId: message.rootMessageId,
    threadId: message.threadId })
    : `/channels/${channelId}/threads/${message.threadId}`
  return `${path}?message=${encodeURIComponent(message.id)}`
}

export const listUnreadChannelMessages = (
  prisma: PrismaClient,
  viewer: UnreadMessageViewer,
  channelId?: string,
  personDisplays?: LivePersonDisplayResolver,
) =>
  listUnreadMessages(prisma, viewer, false, channelId, personDisplays)

export const listUnreadDirectMessages = async (
  prisma: PrismaClient,
  viewer: UnreadMessageViewer,
  personDisplays?: LivePersonDisplayResolver,
): Promise<UnreadDirectMessageRecord[]> =>
  (await listUnreadMessages(prisma, viewer, true, undefined, personDisplays))
    .map(({ href: _href, threadId: _threadId, ...item }) => item)

export const markUnreadChannelMessagesRead = async (
  prisma: PrismaClient,
  input: UnreadMessageViewer,
  scope: { channelIds?: string[]; projectIds?: string[]; threadId?: string },
): Promise<string[]> => {
  const channels = await prisma.channel.findMany({
    where: {
      AND: [buildChannelListWhere(input.userId, input.organizationId, { selectedTeamId: input.teamId })],
      members: { some: { userId: input.userId } },
      ...(scope.channelIds && { id: { in: scope.channelIds } }),
      ...(scope.projectIds && { projectId: { in: scope.projectIds } }),
      ...(scope.threadId && { threads: { some: { id: scope.threadId } } }),
    },
    select: { id: true, threads: { select: { id: true } } },
  })
  const unreadByThread = await loadUnreadCountsByThread(
    prisma, channels.flatMap(({ threads }) => threads.map(({ id }) => id)), input.userId,
  )
  const unreadChannels = channels.filter((channel) =>
    channel.threads.some(({ id }) => unreadByThread.get(id)),
  )
  const readableLists = await Promise.all(
    unreadChannels.map((channel) => listReadableChannelThreadIds(prisma, channel.id, input)),
  )
  const readableIds = readableLists.flatMap((readable) =>
    (readable ?? []).filter((id) => !scope.threadId || scope.threadId === id),
  )
  // Marking a room read marks what the room counts: an agent DM's workspace
  // threads keep their own unread until they are opened or named
  // (docs/plans/2026-12-17-agent-conversation-organisation.md → "One place counts").
  const counted = scope.threadId ? null : await loadRoomCountedThreadIds(prisma, readableIds)
  const threadIds = counted ? readableIds.filter((id) => counted.has(id)) : readableIds
  if (threadIds.length === 0) return []
  return acknowledgeUnreadMessages(prisma, input.userId, Prisma.sql`
    SELECT m.id AS message_id, COALESCE(m.root_message_id, m.id) AS root_id, m.created_at,
      t.id AS thread_id, cm.id AS member_id
    FROM threads t
    JOIN channel_members cm ON cm.channel_id = t.channel_id AND cm.user_id = ${input.userId}::uuid
    JOIN messages m ON m.thread_id = t.id
    ${messageReadStateJoins(input.userId)}
    WHERE t.id = ANY(${threadIds}::uuid[]) AND ${unreadMessagePredicate(input.userId)}
  `)
}

const channelPreviewText = (latestMessage: UnreadMessageRecord['latestMessage']): string => {
  if (latestMessage.restricted || latestMessage.deleted) return ''
  return latestMessage.content.replace(/\s+/g, ' ').trim().slice(0, 240)
}

/**
 * Unified `Channels > INBOX` unread projection scoped strictly to the caller's
 * selected team (`viewer.teamId`) and entitled unread channels (`unreadCount > 0`).
 */
export const listChannelsInboxUnread = async (
  prisma: PrismaClient,
  viewer: UnreadMessageViewer,
  personDisplays?: LivePersonDisplayResolver,
): Promise<ChannelsInboxUnreadResponse> => {
  const [{ records: unreadRecords, metaById }, threadsUnreadTotal] = await Promise.all([
    listUnreadMessagesWithMeta(prisma, viewer, false, undefined, personDisplays),
    countUnreadThreadActivity(prisma, viewer),
  ])

  const direct: ChannelsInboxUnreadResponse['direct'] = []
  const shared: ChannelsInboxUnreadResponse['shared'] = []
  const projectMap = new Map<string, ChannelsInboxUnreadResponse['projects'][number] & { latestMs: number }>()

  for (const record of unreadRecords) {
    if (record.unreadCount <= 0) continue
    const meta = metaById.get(record.channelId)
    if (!meta) continue
    const channelItem = {
      channelId: record.channelId,
      ...(record.threadId ? { threadId: record.threadId } : {}),
      label: record.channelLabel,
      preview: channelPreviewText(record.latestMessage),
      unreadCount: record.unreadCount,
      lastMessageAt: record.latestMessage.createdAt,
      href: record.href,
    }

    if (meta.type === 'dm') {
      direct.push(channelItem)
      continue
    }

    const project = meta.project
    if (meta.projectId && project && !project.channelRoot && project.deletedAt === null) {
      const msgMs = Date.parse(channelItem.lastMessageAt) || 0
      const existing = projectMap.get(project.id)
      if (existing) {
        existing.unreadCount += channelItem.unreadCount
        existing.channels.push(channelItem)
        if (msgMs > existing.latestMs) existing.latestMs = msgMs
      } else {
        projectMap.set(project.id, {
          projectId: project.id,
          name: project.name,
          icon: project.avatarEmoji ?? null,
          pictureUrl: project.avatarAttachmentId ? `/api/attachments/${project.avatarAttachmentId}/thumbnail` : null,
          unreadCount: channelItem.unreadCount,
          channels: [channelItem],
          latestMs: msgMs,
        })
      }
      continue
    }

    shared.push(channelItem)
  }

  const projects = [...projectMap.values()]
    .filter((entry) => entry.unreadCount > 0)
    .sort((left, right) => right.latestMs - left.latestMs)
    .map(({ latestMs: _latestMs, ...entry }) => entry)

  return ChannelsInboxUnreadResponseSchema.parse({
    projects,
    direct,
    shared,
    projectsUnreadTotal: projects.reduce((sum, item) => sum + item.unreadCount, 0),
    directUnreadTotal: direct.reduce((sum, item) => sum + item.unreadCount, 0),
    sharedUnreadTotal: shared.reduce((sum, item) => sum + item.unreadCount, 0),
    threadsUnreadTotal,
  })
}

export const markChannelsInboxRead = async (
  prisma: PrismaClient,
  viewer: UnreadMessageViewer,
  input: ChannelsInboxMarkReadInput,
): Promise<string[]> => {
  if (input.scope === 'threads') {
    return markThreadActivityRead(prisma, viewer)
  }
  if (input.scope === 'project') {
    return markUnreadChannelMessagesRead(prisma, viewer, { projectIds: [input.projectId] })
  }
  if (input.scope === 'channel') {
    return markUnreadChannelMessagesRead(prisma, viewer, { channelIds: [input.channelId] })
  }
  const channels = await prisma.channel.findMany({
    where: {
      AND: [buildChannelListWhere(viewer.userId, viewer.organizationId, { selectedTeamId: viewer.teamId })],
      members: { some: { userId: viewer.userId } },
      ...(input.scope === 'direct'
        ? { type: 'dm' as const }
        : {
            type: { not: 'dm' as const },
            OR: [{ projectId: null }, { project: { channelRoot: true } }],
          }),
    },
    select: { id: true },
  })
  if (channels.length === 0) return []
  return markUnreadChannelMessagesRead(prisma, viewer, { channelIds: channels.map((row) => row.id) })
}
