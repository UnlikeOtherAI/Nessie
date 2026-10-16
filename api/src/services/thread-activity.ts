import type { Prisma, PrismaClient } from '@prisma/client'
import {
  buildAccessibleThreadWhere,
  DEFAULT_CONVERSATION_TITLE,
  hydrateMessageAuthors,
} from '@nessie/team-admin'
import { decodeKeysetCursor, encodeKeysetCursor, parseAgentId, parseChannelId, parseThreadId } from '@nessie/schemas'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { resolveDisclosureViewer } from '@nessie/runtime'

import type { ThreadActivityRecord } from '../contracts/thread-activity.js'
import { evaluateMessageReadAccess } from './message-read-access.js'

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

const activityMessageInclude = {
  user: { select: { id: true } },
  basisScopes: { select: { scopeType: true, scopeId: true } },
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
} satisfies Prisma.MessageInclude

type ActivityMessage = Prisma.MessageGetPayload<{ include: typeof activityMessageInclude }>

const compareMessages = (left: ActivityMessage, right: ActivityMessage): number =>
  left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id)

const toActivityMessage = (
  message: ActivityMessage,
  author: {
    displayName: string | null
    avatarUrl?: string | null
    avatarAttachmentId?: string | null
  } | null | undefined,
) => ({
  id: message.id,
  content: message.deletedAt ? '' : message.content,
  createdAt: message.createdAt.toISOString(),
  agentId: message.agentId ? parseAgentId(message.agentId) : undefined,
  author: message.user
    ? {
        id: message.user.id,
        displayName: author?.displayName ?? null,
        avatarUrl: author?.avatarUrl ?? undefined,
        avatarAttachmentId: author?.avatarAttachmentId ?? undefined,
      }
    : undefined,
})

/**
 * The Threads inbox is deliberately a separate, fail-closed read model. A
 * conversation row must be entitled at both the root and each reply; raw
 * materialised root counters would reveal withheld replies and are never used.
 */
export const listThreadActivity = async (
  prisma: PrismaClient,
  input: {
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
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT)
  const follows = await prisma.messageThreadFollow.findMany({
    where: {
      userId: input.userId,
      rootMessage: {
        rootMessageId: null,
        thread: buildAccessibleThreadWhere(input),
      },
    },
    include: {
      rootMessage: {
        include: {
          ...activityMessageInclude,
          replies: {
            where: { deletedAt: null, role: { not: 'system' } },
            include: activityMessageInclude,
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          },
          conversationReadStates: {
            where: { userId: input.userId },
            select: { lastReadAt: true, lastReadMessageId: true },
          },
          thread: {
            select: {
              id: true,
              agentId: true,
              title: true,
              readStates: { where: { userId: input.userId }, select: { lastReadAt: true } },
              channel: { select: { id: true, label: true } },
            },
          },
        },
      },
    },
  })

  const authorMessages = follows.flatMap(({ rootMessage }) => rootMessage
    ? [rootMessage, ...rootMessage.replies]
    : [])
  const authors = await hydrateMessageAuthors(
    prisma,
    authorMessages.map((message) => ({ id: message.id, user: message.user ? { id: message.user.id } : null })),
    {
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.userId,
      uoaIdentity: input.uoaIdentity,
    },
  )
  const authorByMessageId = new Map(authors.map((item) => [item.id, item.user]))

  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    requiredScopes: follows.flatMap((follow) => [
      ...follow.rootMessage.basisScopes, ...follow.rootMessage.replies.flatMap((reply) => reply.basisScopes),
    ]),
    teamId: input.teamId ?? null,
    uoaIdentity: input.uoaIdentity,
  })
  if (viewer.kind !== 'user') {
    return {
      data: { items: [], unreadTotal: 0 },
      meta: { hasMore: false, nextCursor: null, prevCursor: null },
    }
  }

  const isReadable = async (message: ActivityMessage, channelId: string): Promise<boolean> => {
    const access = await evaluateMessageReadAccess(prisma, {
      channelId,
      message,
      organizationId: input.organizationId,
      viewer,
    })
    return access.readable
  }

  const records: Array<ThreadActivityRecord & { sort: ActivityMessage }> = []
  for (const follow of follows) {
    const root = follow.rootMessage
    if (!root || root.deletedAt) continue
    const channel = root.thread.channel
    if (!(await isReadable(root, channel.id))) continue
    const visibleReplies: ActivityMessage[] = []
    for (const reply of root.replies) {
      if (await isReadable(reply, channel.id)) visibleReplies.push(reply)
    }
    // Activity is somebody else's readable reply. An authored root or own
    // reply creates a follow but must not create a notification for its author.
    const externalReplies = visibleReplies.filter((reply) => reply.userId !== input.userId)
    const latestReply = externalReplies.at(-1)
    if (!latestReply) continue
    const state = root.conversationReadStates[0]
    const legacy = root.thread.readStates[0]
    const watermarkAt = state?.lastReadAt ?? legacy?.lastReadAt ?? new Date(0)
    const watermarkId = state?.lastReadMessageId ?? ''
    const unread = compareMessages(latestReply, { ...latestReply, createdAt: watermarkAt, id: watermarkId }) > 0
    records.push({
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
      channelId: parseChannelId(channel.id),
      channelLabel: channel.label,
      root: toActivityMessage(root, authorByMessageId.get(root.id)),
      latestReply: toActivityMessage(latestReply, authorByMessageId.get(latestReply.id)),
      // The Threads inbox cannot reveal that an otherwise withheld reply
      // exists. Its count is therefore the same disclosure-filtered set it
      // renders and uses for unread state.
      replyCount: visibleReplies.length,
      unread,
      sort: latestReply,
    })
  }

  records.sort((left, right) => compareMessages(right.sort, left.sort))
  const activity = input.unreadOnly ? records.filter((record) => record.unread) : records
  const cursor = decodeKeysetCursor(input.cursor)
  const filtered = cursor
    ? activity.filter((record) =>
      compareMessages(record.sort, { ...record.sort, createdAt: cursor.createdAt, id: cursor.id }) < 0,
    )
    : activity
  const page = filtered.slice(0, limit)
  const first = page.at(0)
  const last = page.at(-1)
  const hasMore = filtered.length > limit
  return {
    data: {
      items: page.map(({ sort: _sort, ...record }) => record),
      unreadTotal: records.filter((record) => record.unread).length,
    },
    meta: {
      hasMore,
      nextCursor: hasMore && last ? encodeKeysetCursor(last.sort) : null,
      prevCursor: cursor && first ? encodeKeysetCursor(first.sort) : null,
    },
  }
}
