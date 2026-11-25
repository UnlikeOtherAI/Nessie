import { Prisma, type PrismaClient } from '@prisma/client'
import {
  buildChannelMessagePath,
  parseChannelId,
  UnreadDirectMessageRecordSchema,
  type UnreadDirectMessageRecord,
} from '@nessie/schemas'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { z } from 'zod'

import { resolveDisclosureViewer } from '@nessie/runtime'
import { loadUnreadCountsByThread, messageReadStateJoins, unreadMessagePredicate } from '@nessie/team-admin'

import { acknowledgeUnreadMessages } from './bulk-message-read.js'
import { buildChannelListWhere } from './channels.js'
import { evaluateMessageReadAccess } from './message-read-access.js'
import { listReadableChannelThreadIds } from './message-read-state.js'

type UnreadMessageRow = {
  message_id: string
  thread_id: string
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
 * The unread inbox is a projection of the existing channel read
 * cursors, not a second unread store. A conversation cursor takes precedence
 * for replies; the container cursor remains the safe baseline for every other
 * message.
 */
const findLatestUnreadMessageByThread = async (
  prisma: PrismaClient,
  input: { threadIds: string[]; userId: string },
): Promise<Map<string, string>> => {
  if (input.threadIds.length === 0) return new Map()

  // Newest first per thread on the thread keyset index, stopping at the first
  // unread row, instead of sorting every message of every thread.
  const rows = await prisma.$queryRaw<UnreadMessageRow[]>(Prisma.sql`
    SELECT t.id AS thread_id, latest.message_id
    FROM "threads" t
    JOIN "channel_members" cm ON cm.channel_id = t.channel_id AND cm.user_id = ${input.userId}::uuid
    CROSS JOIN LATERAL (
      SELECT m.id AS message_id
      FROM "messages" m
      ${messageReadStateJoins(input.userId)}
      WHERE m.thread_id = t.id
        AND ${unreadMessagePredicate(input.userId)}
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) latest
    WHERE t.id IN (${Prisma.join(input.threadIds.map((id) => Prisma.sql`${id}::uuid`))})
  `)

  return new Map(rows.map((row) => [row.thread_id, row.message_id]))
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
  const channels = await prisma.channel.findMany({
    where: {
      AND: [buildChannelListWhere(input.userId, input.organizationId, { selectedTeamId: input.teamId })],
      members: { some: { userId: input.userId } },
      ...(directOnly ? { type: 'dm' as const } : {}),
      ...(channelId ? { id: channelId } : {}),
    },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      label: true,
      threads: { orderBy: { createdAt: 'asc' }, select: { agentId: true, id: true } },
    },
  })
  const threadIds = channelId && channels.length > 0
    ? await listReadableChannelThreadIds(prisma, channelId, input) ?? []
    : channels.flatMap((channel) => channel.threads.map((thread) => thread.id))
  const unreadByThread = await loadUnreadCountsByThread(prisma, threadIds, input.userId)
  return channels.flatMap((channel) => {
    const defaultThreadId = channel.threads.find((thread) => !thread.agentId)?.id
    const unreadThreads = channel.threads.flatMap(({ id }) => {
      const count = unreadByThread.get(id) ?? 0
      return count > 0 ? [{ id, count }] : []
    })
    if (channelId) return unreadThreads.map(({ id, count }) => ({
      id: channel.id, label: channel.label, previewThreadIds: [id], unreadCount: count,
    }))
    const previewThreadIds = directOnly
      ? unreadThreads.filter((thread) => thread.id === defaultThreadId).map((thread) => thread.id)
      : unreadThreads.map((thread) => thread.id)
    const unreadCount = unreadThreads.reduce((total, thread) => total + thread.count, 0)
    return previewThreadIds.length > 0
      ? [{ id: channel.id, label: channel.label, previewThreadIds, unreadCount }]
      : []
  })
}

const listUnreadMessages = async (
  prisma: PrismaClient,
  input: UnreadMessageViewer,
  directOnly: boolean,
  channelId?: string,
): Promise<UnreadMessageRecord[]> => {
  const unreadChannels = await listUnreadChannels(prisma, input, directOnly, channelId)
  const latestMessageIdByThread = await findLatestUnreadMessageByThread(prisma, {
    threadIds: unreadChannels.flatMap((channel) => channel.previewThreadIds),
    userId: input.userId,
  })
  if (latestMessageIdByThread.size === 0) return []

  const messages = await prisma.message.findMany({
    where: { id: { in: [...latestMessageIdByThread.values()] } },
    include: previewMessageInclude,
  })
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
      for (const threadId of channel.previewThreadIds) {
        const id = latestMessageIdByThread.get(threadId)
        const candidate = id ? messagesById.get(id) : undefined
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
        channelLabel: channel.label,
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
  if (!channelId) return records

  // Withheld previews share the room destination. Keep one room-level row
  // without exposing the identities or number of the withheld threads.
  const restricted = records.filter((record) => record.latestMessage.restricted)
  const latestRestricted = restricted[0]
  if (!latestRestricted) return records
  const unreadCount = restricted.reduce((total, record) => total + record.unreadCount, 0)
  return records.flatMap((record) => {
    if (record === latestRestricted) return [{ ...record, unreadCount }]
    return record.latestMessage.restricted ? [] : [record]
  })
}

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

export const listUnreadChannelMessages = (prisma: PrismaClient, viewer: UnreadMessageViewer, channelId?: string) =>
  listUnreadMessages(prisma, viewer, false, channelId)

export const listUnreadDirectMessages = async (
  prisma: PrismaClient,
  viewer: UnreadMessageViewer,
): Promise<UnreadDirectMessageRecord[]> =>
  (await listUnreadMessages(prisma, viewer, true)).map(({ href: _href, threadId: _threadId, ...item }) => item)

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
  const threadIds: string[] = []
  for (const channel of channels) {
    if (!channel.threads.some(({ id }) => unreadByThread.get(id))) continue
    const readable = await listReadableChannelThreadIds(prisma, channel.id, input) ?? []
    threadIds.push(...readable.filter((id) => !scope.threadId || scope.threadId === id))
  }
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
