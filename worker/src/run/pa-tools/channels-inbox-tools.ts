import {
  resolveDisclosureViewer,
  viewerSatisfiesBasis,
  withDevSectionAccess,
  type DisclosureViewer,
} from '@nessie/runtime'
import {
  ChannelsInboxMarkReadInputSchema,
  ChannelsInboxUnreadResponseSchema,
  redactDetectedSecrets,
  type ChannelsInboxMarkReadInput,
  type ChannelsInboxUnreadResponse,
} from '@nessie/schemas'
import {
  buildAccessibleThreadWhere,
  DEFAULT_CONVERSATION_TITLE,
  loadUnreadCountsByThread,
} from '@nessie/team-admin'
import {
  loadRoomCountedThreadIds, loadUnreadReplyCounts, messageReadStateJoins, unreadMessagePredicate,
} from '@nessie/team-admin/feed-visibility'
import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildVisibleChannelWhere, resolveLiveActingMember } from './access.js'
import {
  recordChannelDirectoryRead,
  recordMessageChannelRead,
  recordPrivateConversationMessageRead,
} from './message-search-basis.js'
import { truncate } from './tool-output.js'

export type ChannelsInboxDependencies = {
  /** Which threads count towards their room (`roomCountedThreadSql`). */
  loadRoomCountedThreadIds?: (prisma: PrismaClient, threadIds: string[]) => Promise<Set<string>>
  loadThreadUnreadCounts?: (
    prisma: PrismaClient,
    threadIds: string[],
    userId: string,
  ) => Promise<Map<string, number>>
  loadReplyUnreadCounts?: (
    prisma: PrismaClient,
    rootMessageIds: string[],
    userId: string,
  ) => Promise<Map<string, number>>
  acknowledgeUnreadCandidates?: (input: {
    prisma: PrismaClient
    userId: string
    threadIds: string[]
    rootMessageIds: string[]
  }) => Promise<number>
}

const ThreadsListSchema = z.object({
  limit: z.number().int().min(1).max(50).optional(),
  unreadOnly: z.boolean().optional(),
}).strict()

const resolveInboxMember = async (context: BuiltinToolRuntimeContext) => {
  const member = await resolveLiveActingMember(context)
  if (!member.uoaMembershipVerified && !await context.prisma.teamMember.findFirst({
    where: { userId: member.userId, teamId: member.teamId,
      team: { project: { organizationId: member.organizationId } } },
    select: { teamId: true },
  })) throw new Error('Your current team access does not allow this action.')
  return member
}

const isReadablePreviewMessage = (
  message: {
    deletedAt?: Date | null
    role?: string
    basisScopes?: Array<{ scopeId: string; scopeType: string }>
  } | undefined,
  viewer: DisclosureViewer,
  context: BuiltinToolRuntimeContext,
): boolean => {
  if (!message || message.deletedAt || message.role === 'system') return false
  const basis = message.basisScopes ?? []
  if (!viewerSatisfiesBasis(basis, viewer)) return false
  // Any restricted preview returned to the model can enter a subsequent reply,
  // so stamp every basis scope it carries — never only Dev scopes.
  if (basis.length > 0) {
    if (!context.consumedSources) return false
    context.consumedSources.assembled().addAll(basis)
  }
  return true
}

const normalizedChannelVisibility = (channel: {
  type?: string | null
  systemChannelType?: string | null
  visibility: string
}): string => (channel.type === 'dm' || Boolean(channel.systemChannelType) ? 'private' : channel.visibility)

const PREVIEW_DISCLOSURE_SELECT = {
  id: true, agentId: true, userId: true, onBehalfOfUserId: true, metadata: true, content: true,
  createdAt: true, role: true,
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
} as const

const toPrivatePreviewRecord = (
  channelId: string,
  channelVisibility: string,
  message: {
    agentId?: string | null
    userId?: string | null
    onBehalfOfUserId?: string | null
    metadata?: unknown
    role?: string
    disclosureSources?: readonly { sourceAuthorUserId: string | null; sourceChannelId: string }[]
  },
): Parameters<typeof recordPrivateConversationMessageRead>[1][number] => ({
  agentId: message.agentId ?? null, channelId, channelVisibility,
  disclosureSources: message.disclosureSources ?? [], metadata: message.metadata ?? null,
  onBehalfOfUserId: message.onBehalfOfUserId ?? null, role: message.role ?? 'user',
  userId: message.userId ?? null,
})

const defaultAcknowledgeUnreadCandidates = async (input: {
  prisma: PrismaClient
  userId: string
  threadIds: string[]
  rootMessageIds: string[]
}): Promise<number> => {
  if (input.threadIds.length === 0 && input.rootMessageIds.length === 0) return 0
  const filter = input.rootMessageIds.length > 0
    ? Prisma.sql`m."deleted_at" IS NULL AND COALESCE(m."root_message_id", m."id") IN (${Prisma.join(
        input.rootMessageIds.map((id) => Prisma.sql`${id}::uuid`),
      )})`
    : Prisma.sql`m."deleted_at" IS NULL AND t."id" IN (${Prisma.join(
        input.threadIds.map((id) => Prisma.sql`${id}::uuid`),
      )})`
  const rows = await input.prisma.$queryRaw<Array<{ root_id: string }>>(Prisma.sql`
    WITH unread AS MATERIALIZED (
      SELECT
        COALESCE(m."root_message_id", m."id") AS root_id,
        m."id" AS message_id,
        m."created_at" AS created_at,
        t."id" AS thread_id,
        cm."id" AS member_id
      FROM "messages" m
      JOIN "threads" t ON t."id" = m."thread_id"
      JOIN "channel_members" cm ON cm."channel_id" = t."channel_id" AND cm."user_id" = ${input.userId}::uuid
      ${messageReadStateJoins(input.userId)}
      WHERE ${filter}
        AND ${unreadMessagePredicate(input.userId)}
    ),
    clear_marks AS (
      DELETE FROM "message_unread_marks" mark USING unread
      WHERE mark."member_id" = unread.member_id AND mark."message_id" = unread.message_id
    ),
    newest AS (
      SELECT DISTINCT ON (root_id) root_id, message_id, created_at, thread_id
      FROM unread
      ORDER BY root_id, created_at DESC, (message_id <> root_id) DESC, message_id DESC
    ),
    acknowledge AS (
      INSERT INTO "message_conversation_read_states" AS state (
        "id", "root_message_id", "user_id", "last_read_at", "last_read_message_id", "created_at", "updated_at"
      )
      SELECT gen_random_uuid(), newest.root_id, ${input.userId}::uuid,
        GREATEST(newest.created_at, legacy."last_read_at"),
        CASE WHEN legacy."last_read_at" > newest.created_at
          OR (legacy."last_read_at" = newest.created_at AND newest.message_id = newest.root_id)
          THEN NULL ELSE newest.message_id END,
        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      FROM newest
      LEFT JOIN "thread_read_states" legacy ON legacy."thread_id" = newest.thread_id AND legacy."user_id" = ${input.userId}::uuid
      ORDER BY newest.root_id
      ON CONFLICT ("root_message_id", "user_id") DO UPDATE
      SET "last_read_at" = EXCLUDED."last_read_at",
        "last_read_message_id" = EXCLUDED."last_read_message_id",
        "updated_at" = CURRENT_TIMESTAMP
      WHERE EXCLUDED."last_read_at" > state."last_read_at"
        OR (EXCLUDED."last_read_at" = state."last_read_at"
          AND EXCLUDED."last_read_message_id" <> EXCLUDED."root_message_id"
          AND (state."last_read_message_id" IS NULL
            OR state."last_read_message_id" = state."root_message_id"
            OR EXCLUDED."last_read_message_id" > state."last_read_message_id"))
    )
    SELECT DISTINCT root_id FROM unread
  `)
  return rows.length
}

/** Summarize unread Projects, Direct, Shared channels, and followed Threads inside the selected team. */
export const runChannelsInboxUnreadTool = async (
  context: BuiltinToolRuntimeContext,
  _input: Record<string, unknown>,
  deps: ChannelsInboxDependencies = {},
): Promise<ToolExecutionResult> => {
  const member = await resolveInboxMember(context)
  const { organizationId, teamId, userId } = member

  const channels = await context.prisma.channel.findMany({
    where: {
      ...buildVisibleChannelWhere(organizationId, userId, teamId),
      archivedAt: null,
      members: { some: { userId } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      label: true,
      type: true,
      visibility: true,
      topic: true,
      project: {
        select: {
          id: true,
          name: true,
          archivedAt: true,
          channelRoot: true,
          avatarEmoji: true,
          avatarAttachmentId: true,
        },
      },
      threads: {
        where: buildAccessibleThreadWhere(member),
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          updatedAt: true,
          messages: {
            where: { deletedAt: null, role: { not: 'system' } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: {
              ...PREVIEW_DISCLOSURE_SELECT, deletedAt: true,
              basisScopes: { select: { scopeId: true, scopeType: true } },
            },
          },
        },
      },
    },
  })

  recordChannelDirectoryRead(context, channels)
  // A room's unread is its own threads': an agent DM's workspaces raise no
  // unread of their own here, their news does under its card.
  const candidateThreadIds = channels.flatMap((channel) => channel.threads.map((thread) => thread.id))
  const roomThreadIds = await (deps.loadRoomCountedThreadIds ?? loadRoomCountedThreadIds)(
    context.prisma, candidateThreadIds)
  const threadIds = candidateThreadIds.filter((id) => roomThreadIds.has(id))

  const [unreadByThread, reader, follows] = await Promise.all([
    (deps.loadThreadUnreadCounts ?? loadUnreadCountsByThread)(context.prisma, threadIds, userId),
    resolveDisclosureViewer(context.prisma, organizationId, userId, { teamId, sourceActor: member.actorContext }),
    context.prisma.messageThreadFollow.findMany({
      where: {
        userId,
        rootMessage: {
          rootMessageId: null,
          deletedAt: null,
          thread: buildAccessibleThreadWhere(member),
        },
      },
      select: { rootMessageId: true },
    }),
  ])

  const viewer = await withDevSectionAccess(context.prisma, reader,
    channels.flatMap(c => c.threads.flatMap(t => t.messages[0]?.basisScopes ?? [])))
  const followCounts = await (deps.loadReplyUnreadCounts ?? loadUnreadReplyCounts)(
    context.prisma,
    follows.map((row) => row.rootMessageId),
    userId,
  )
  let threadsUnreadTotal = 0
  for (const count of followCounts.values()) {
    threadsUnreadTotal += count
  }

  type UnreadProject = ChannelsInboxUnreadResponse['projects'][number]
  const projectsMap = new Map<string, UnreadProject>()
  const direct: ChannelsInboxUnreadResponse['direct'] = []
  const shared: ChannelsInboxUnreadResponse['shared'] = []
  const previewChannels: Array<{ id: string; visibility: string }> = []
  const privatePreviewMessages: Array<Parameters<typeof recordPrivateConversationMessageRead>[1][number]> = []

  for (const channel of channels) {
    let unreadCount = 0
    for (const thread of channel.threads) {
      unreadCount += unreadByThread.get(thread.id) ?? 0
    }
    if (unreadCount <= 0) continue

    const latestThread = channel.threads.find((thread) => (unreadByThread.get(thread.id) ?? 0) > 0)
    const latestMsg = latestThread?.messages[0]
    const preview = isReadablePreviewMessage(latestMsg, viewer, context)
      ? truncate(redactDetectedSecrets(latestMsg!.content), 140)
      : ''
    if (preview && latestMsg) {
      const channelVisibility = normalizedChannelVisibility(channel)
      previewChannels.push({ id: channel.id, visibility: channelVisibility })
      privatePreviewMessages.push(toPrivatePreviewRecord(channel.id, channelVisibility, latestMsg))
    }
    const lastMessageAt = (latestMsg?.createdAt ?? latestThread?.updatedAt ?? new Date(0)).toISOString()
    const item = {
      channelId: channel.id,
      ...(latestThread?.id ? { threadId: latestThread.id } : {}),
      label: channel.label,
      preview,
      unreadCount,
      lastMessageAt,
      href: `/channels/${channel.id}`,
    }

    if (channel.type === 'dm') {
      direct.push(item)
    } else if (channel.project && !channel.project.archivedAt && !channel.project.channelRoot) {
      const existing: UnreadProject = projectsMap.get(channel.project.id) ?? {
        projectId: channel.project.id,
        name: channel.project.name,
        icon: channel.project.avatarEmoji ?? null,
        pictureUrl: channel.project.avatarAttachmentId
          ? `/api/attachments/${channel.project.avatarAttachmentId}/thumbnail`
          : null,
        unreadCount: 0,
        channels: [],
      }
      existing.unreadCount += unreadCount
      existing.channels.push(item)
      projectsMap.set(channel.project.id, existing)
    } else {
      shared.push(item)
    }
  }

  if (previewChannels.length > 0) {
    recordMessageChannelRead(context, previewChannels)
    recordPrivateConversationMessageRead(context, privatePreviewMessages)
  }

  const projects = [...projectsMap.values()]
  const payload = ChannelsInboxUnreadResponseSchema.parse({
    projects,
    direct,
    shared,
    projectsUnreadTotal: projects.reduce((sum, item) => sum + item.unreadCount, 0),
    directUnreadTotal: direct.reduce((sum, item) => sum + item.unreadCount, 0),
    sharedUnreadTotal: shared.reduce((sum, item) => sum + item.unreadCount, 0),
    threadsUnreadTotal,
  })

  return {
    inputSummary: `teamId=${teamId}`,
    outputPreview: JSON.stringify(payload),
    toolName: 'channels_inbox_unread',
  }
}

/** List followed discussion threads inside the selected team with unread reply counts. */
export const runChannelsThreadsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: ChannelsInboxDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = ThreadsListSchema.parse(input)
  const member = await resolveInboxMember(context)
  const { organizationId, teamId, userId } = member
  const limit = args.limit ?? 20

  const follows = await context.prisma.messageThreadFollow.findMany({
    where: {
      userId,
      rootMessage: {
        rootMessageId: null,
        deletedAt: null,
        thread: buildAccessibleThreadWhere(member),
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit,
    select: {
      rootMessageId: true,
      rootMessage: {
        select: {
          ...PREVIEW_DISCLOSURE_SELECT,
          basisScopes: { select: { scopeId: true, scopeType: true } },
          thread: {
            select: {
              id: true, title: true,
              channel: {
                select: { id: true, label: true, systemChannelType: true, visibility: true, type: true, topic: true },
              },
            },
          },
          replies: {
            where: { deletedAt: null, role: { not: 'system' }, basisScopes: { none: {} } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: PREVIEW_DISCLOSURE_SELECT,
          },
        },
      },
    },
  })

  const [unreadCounts, reader] = await Promise.all([
    (deps.loadReplyUnreadCounts ?? loadUnreadReplyCounts)(
      context.prisma,
      follows.map((follow) => follow.rootMessageId),
      userId,
    ),
    resolveDisclosureViewer(context.prisma, organizationId, userId, { teamId, sourceActor: member.actorContext }),
  ])

  const viewer = await withDevSectionAccess(context.prisma, reader,
    follows.flatMap(follow => follow.rootMessage.basisScopes ?? []))
  const channelsRead: Array<{ id: string; visibility: string }> = []
  const privateThreadPreviews: Array<Parameters<typeof recordPrivateConversationMessageRead>[1][number]> = []
  const items = follows.flatMap((follow) => {
    const unreadCount = unreadCounts.get(follow.rootMessageId) ?? 0
    if (args.unreadOnly && unreadCount === 0) return []
    const root = follow.rootMessage
    const channel = root.thread.channel
    const latestReply = root.replies[0]
    const usedReply = Boolean(latestReply?.content)
    const previewRaw = usedReply ? latestReply!.content : (isReadablePreviewMessage(root, viewer, context) ? root.content : '')
    const preview = previewRaw ? truncate(redactDetectedSecrets(previewRaw), 140) : ''
    if (preview) {
      const channelVisibility = normalizedChannelVisibility(channel)
      channelsRead.push({ id: channel.id, visibility: channelVisibility })
      privateThreadPreviews.push(toPrivatePreviewRecord(channel.id, channelVisibility, usedReply ? latestReply! : root))
    }
    return [{
      rootMessageId: follow.rootMessageId,
      threadId: root.thread.id,
      channelId: channel.id,
      channelLabel: channel.label,
      title: root.thread.title ?? DEFAULT_CONVERSATION_TITLE,
      unreadCount,
      lastActivityAt: (latestReply?.createdAt ?? root.createdAt).toISOString(),
      preview,
      href: `/channels/${channel.id}?rootMessageId=${encodeURIComponent(follow.rootMessageId)}`,
    }]
  })

  if (channelsRead.length > 0) {
    recordMessageChannelRead(context, channelsRead)
    recordPrivateConversationMessageRead(context, privateThreadPreviews)
  }

  return {
    inputSummary: `unreadOnly=${Boolean(args.unreadOnly)} limit=${limit}`,
    outputPreview: JSON.stringify({ items }),
    toolName: 'channels_threads_list',
  }
}

/** Mark entitled unread Channels > INBOX conversations read inside the selected team. */
export const runChannelsMarkReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: ChannelsInboxDependencies = {},
): Promise<ToolExecutionResult> => {
  const args: ChannelsInboxMarkReadInput = ChannelsInboxMarkReadInputSchema.parse(input)
  const member = await resolveInboxMember(context)
  const { organizationId, teamId, userId } = member

  let threadIds: string[] = []
  let rootMessageIds: string[] = []

  if (args.scope === 'threads') {
    const follows = await context.prisma.messageThreadFollow.findMany({
      where: {
        userId,
        rootMessage: {
          rootMessageId: null,
          deletedAt: null,
          thread: buildAccessibleThreadWhere(member),
        },
      },
      select: { rootMessageId: true },
    })
    rootMessageIds = follows.map((row) => row.rootMessageId)
  } else {
    const channelFilter: Prisma.ChannelWhereInput = args.scope === 'channel'
      ? { id: args.channelId }
      : args.scope === 'project'
        ? { projectId: args.projectId, archivedAt: null }
        : args.scope === 'direct'
          ? { type: 'dm', archivedAt: null }
          : { type: { not: 'dm' }, OR: [{ projectId: null }, { project: { channelRoot: true } }] }

    const channels = await context.prisma.channel.findMany({
      where: {
        AND: [buildVisibleChannelWhere(organizationId, userId, teamId), channelFilter],
        archivedAt: null,
        members: { some: { userId } },
      },
      select: {
        id: true,
        threads: {
          where: buildAccessibleThreadWhere(member),
          select: { id: true },
        },
      },
    })
    if (args.scope === 'channel' && channels.length === 0) {
      throw new Error('Channel not found or outside the selected team.')
    }
    // Marking rooms read marks what the rooms count: an agent DM's workspace
    // threads keep their own unread until they are opened.
    const roomThreadIds = channels.flatMap((channel) => channel.threads.map((thread) => thread.id))
    const counted = await (deps.loadRoomCountedThreadIds ?? loadRoomCountedThreadIds)(context.prisma, roomThreadIds)
    threadIds = roomThreadIds.filter((id) => counted.has(id))
  }

  const acknowledged = await (deps.acknowledgeUnreadCandidates ?? defaultAcknowledgeUnreadCandidates)({
    prisma: context.prisma,
    userId,
    threadIds,
    rootMessageIds,
  })

  return {
    inputSummary: `scope=${args.scope}`,
    outputPreview: JSON.stringify({
      markedRead: acknowledged,
      scope: args.scope,
      teamId,
    }),
    toolName: 'channels_mark_read',
  }
}
