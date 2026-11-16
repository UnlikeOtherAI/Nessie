import { Prisma, type PrismaClient } from '@prisma/client'
import {
  parseChannelId,
  UnreadDirectMessageRecordSchema,
  type UnreadDirectMessageRecord,
} from '@nessie/schemas'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

import { resolveDisclosureViewer } from '@nessie/runtime'
import { loadUnreadCountsByThread, messageReadStateJoins, unreadMessagePredicate } from '@nessie/team-admin'

import { buildChannelListWhere } from './channels.js'
import { evaluateMessageReadAccess } from './message-read-access.js'

type UnreadMessageRow = {
  message_id: string
  thread_id: string
}

const previewMessageInclude = {
  basisScopes: { select: { scopeId: true, scopeType: true } },
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
} satisfies Prisma.MessageInclude

/**
 * The direct-message inbox is a projection of the existing channel read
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
    FROM unnest(ARRAY[${Prisma.join(input.threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))}]) AS t(id)
    CROSS JOIN LATERAL (
      SELECT m.id AS message_id
      FROM "messages" m
      ${messageReadStateJoins(input.userId)}
      WHERE m.thread_id = t.id
        AND ${unreadMessagePredicate(input.userId)}
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) latest
  `)

  return new Map(rows.map((row) => [row.thread_id, row.message_id]))
}

/**
 * The direct messages of the channel list (`buildChannelListWhere`), with
 * their General thread and every thread's unread count — and nothing else the
 * list assembles. This endpoint polls, so it must not rebuild the whole
 * sidebar (every room's unread, recency, PA presences and team names) to
 * answer a question about DMs.
 */
const listUnreadDirectMessageChannels = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string },
) => {
  const channels = await prisma.channel.findMany({
    where: {
      AND: [buildChannelListWhere(input.userId, input.organizationId, { selectedTeamId: input.teamId })],
      type: 'dm',
    },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      label: true,
      threads: { orderBy: { createdAt: 'asc' }, select: { agentId: true, id: true } },
    },
  })
  const unreadByThread = await loadUnreadCountsByThread(
    prisma,
    channels.flatMap((channel) => channel.threads.map((thread) => thread.id)),
    input.userId,
  )
  return channels.flatMap((channel) => {
    // The room's General thread, as the channel list resolves it. A DM
    // without one has nothing in its feed to preview.
    const defaultThreadId = channel.threads.find((thread) => !thread.agentId)?.id
    // The badge is the room's, across every thread, as in the channel list.
    const unreadCount = channel.threads.reduce(
      (total, thread) => total + (unreadByThread.get(thread.id) ?? 0), 0)
    return defaultThreadId && unreadCount > 0
      ? [{ defaultThreadId, id: channel.id, label: channel.label, unreadCount }]
      : []
  })
}

export const listUnreadDirectMessages = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    /** The request that is reading, as the feed judges the same messages. */
    sourceActor?: AuthorizedActionContext
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    userId: string
  },
): Promise<UnreadDirectMessageRecord[]> => {
  const unreadChannels = await listUnreadDirectMessageChannels(prisma, input)
  const latestMessageIdByThread = await findLatestUnreadMessageByThread(prisma, {
    threadIds: unreadChannels.map((channel) => channel.defaultThreadId),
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
      const messageId = latestMessageIdByThread.get(channel.defaultThreadId)
      const message = messageId ? messagesById.get(messageId) : undefined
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
        latestMessage: {
          content: access.readable && !message.deletedAt ? message.content : '',
          createdAt: message.createdAt.toISOString(),
          ...(message.deletedAt ? { deleted: true as const } : {}),
          ...(!access.readable ? { restricted: true as const } : {}),
        },
        unreadCount: channel.unreadCount,
      }
      return {
        record: UnreadDirectMessageRecordSchema.parse(record),
        sortAt: message.createdAt,
      }
    }),
  )

  return items
    .filter((item): item is { record: UnreadDirectMessageRecord; sortAt: Date } => item !== null)
    .sort((left, right) => right.sortAt.getTime() - left.sortAt.getTime())
    .map((item) => item.record)
}
