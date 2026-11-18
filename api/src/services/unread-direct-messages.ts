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

import { buildChannelListWhere } from './channels.js'
import { evaluateMessageReadAccess } from './message-read-access.js'

type UnreadMessageRow = {
  message_id: string
  thread_id: string
}

const UnreadMessageRecordSchema = UnreadDirectMessageRecordSchema.extend({ href: z.string().startsWith('/channels/') })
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
 * Use the channel list's team and visibility filters and the same unread
 * cursors. The older DM endpoint still previews General only.
 */
const listUnreadChannels = async (
  prisma: PrismaClient,
  input: UnreadMessageViewer,
  directOnly: boolean,
) => {
  const channels = await prisma.channel.findMany({
    where: {
      AND: [buildChannelListWhere(input.userId, input.organizationId, { selectedTeamId: input.teamId })],
      ...(directOnly ? { type: 'dm' as const } : {}),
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
    const defaultThreadId = channel.threads.find((thread) => !thread.agentId)?.id
    const unreadThreads = channel.threads.filter((thread) => (unreadByThread.get(thread.id) ?? 0) > 0)
    const previewThreadIds = directOnly
      ? unreadThreads.filter((thread) => thread.id === defaultThreadId).map((thread) => thread.id)
      : unreadThreads.map((thread) => thread.id)
    const unreadCount = unreadThreads.reduce((total, thread) => total + (unreadByThread.get(thread.id) ?? 0), 0)
    return previewThreadIds.length > 0
      ? [{ id: channel.id, label: channel.label, previewThreadIds, unreadCount }]
      : []
  })
}

const listUnreadMessages = async (
  prisma: PrismaClient,
  input: UnreadMessageViewer,
  directOnly: boolean,
): Promise<UnreadMessageRecord[]> => {
  const unreadChannels = await listUnreadChannels(prisma, input, directOnly)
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
        unreadCount: channel.unreadCount,
      }
      return {
        record: UnreadMessageRecordSchema.parse(record),
        sortAt: message.createdAt,
      }
    }),
  )

  return items
    .filter((item): item is { record: UnreadMessageRecord; sortAt: Date } => item !== null)
    .sort((left, right) => right.sortAt.getTime() - left.sortAt.getTime())
    .map((item) => item.record)
}

const unreadMessageHref = (
  channelId: string,
  message: { id: string; rootMessageId: string | null; threadId: string },
): string => message.rootMessageId
  ? buildChannelMessagePath({ channelId, messageId: message.id, rootMessageId: message.rootMessageId,
    threadId: message.threadId })
  : `/channels/${channelId}/threads/${message.threadId}`

export const listUnreadChannelMessages = (prisma: PrismaClient, viewer: UnreadMessageViewer) =>
  listUnreadMessages(prisma, viewer, false)

export const listUnreadDirectMessages = async (
  prisma: PrismaClient,
  viewer: UnreadMessageViewer,
): Promise<UnreadDirectMessageRecord[]> =>
  (await listUnreadMessages(prisma, viewer, true)).map(({ href: _href, ...item }) => item)
