import { Prisma } from '@prisma/client'
import type { Channel, PrismaClient } from '@prisma/client'
import {
  ChannelDecisionPolicySchema,
  isAdminRole,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseThreadId,
  parseUserId,
} from '@nessie/schemas'
import type { AuthorizedActionContext, ChannelRecord } from '@nessie/schemas'

import { isAnnouncementAdministrator } from './channel-announcement-authority.js'
import { canManageChannelAgents } from './channel-agent-authority.js'
import { isPrivateAgentHomeDmKey } from './private-agent-home-key.js'
import { canModifyChannel } from './resource-authority.js'

type ChannelWithProject = Channel & {
  project?: {
    channelRoot: boolean
    id: string
    name: string
  }
  team?: {
    name: string
    externalTeamId?: string | null
  }
}

type ThreadUnreadRow = {
  thread_id: string
  unread_count: bigint | number
}

type ThreadLastMessageRow = {
  thread_id: string
  last_message_at: Date | null
}

type ChannelLastMessageRow = {
  channel_id: string
  last_message_at: Date | null
}

export type TeamProjectScope = {
  projectId: string
  projectName: string
  teamName: string
}

export const resolveDmUserId = (
  channel: Pick<Channel, 'dmKey' | 'systemChannelType' | 'type'>,
  userId?: string,
): ReturnType<typeof parseUserId> | null => {
  if (channel.type !== 'dm' || channel.systemChannelType || !channel.dmKey || !userId) {
    return null
  }
  // A private agent's home is with an agent, whose id would otherwise be read
  // as a person's here and send the room's people-only paths (its title star
  // among them) after somebody who does not exist.
  if (isPrivateAgentHomeDmKey(channel.dmKey)) {
    return null
  }

  const participantIds = channel.dmKey.split(':').slice(2)
  if (participantIds.length !== 2) {
    return null
  }
  const targetId = participantIds.find((candidate) => candidate !== userId) ?? participantIds[0]
  return targetId ? parseUserId(targetId) : null
}

export const isGroupDm = (
  channel: Pick<Channel, 'dmKey' | 'systemChannelType' | 'type'>,
): boolean =>
  channel.type === 'dm'
  && !channel.systemChannelType
  && channel.dmKey?.split(':')[2] === 'group'

// Shared include so create/upsert sites return the channel's explicit project
// and team in one query — mapChannelRecord then never needs a follow-up lookup.
export const channelTeamInclude = {
  project: {
    select: { channelRoot: true, id: true, name: true },
  },
  team: {
    select: {
      name: true,
      externalTeamId: true,
    },
  },
} satisfies Prisma.ChannelInclude

export const loadTeamProjectScope = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string
  },
): Promise<TeamProjectScope | null> => {
  const team = await prisma.team.findUnique({
    where: { id: input.teamId },
    select: {
      name: true,
      project: {
        select: {
          channelRoot: true,
          id: true,
          name: true,
          organizationId: true,
        },
      },
    },
  })

  if (!team || team.project.organizationId !== input.organizationId) {
    return null
  }

  return {
    projectId: team.project.id,
    projectName: team.project.name,
    teamName: team.name,
  }
}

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
  const rows = await prisma.$queryRaw<ThreadUnreadRow[]>(Prisma.sql`
    SELECT
      t.id AS thread_id,
      COUNT(m.id) FILTER (
        WHERE COALESCE(mcrs.last_read_at, trs.last_read_at) IS NULL
          OR m.created_at > COALESCE(mcrs.last_read_at, trs.last_read_at)
      ) AS unread_count
    FROM "threads" t
    LEFT JOIN "thread_read_states" trs
      ON trs.thread_id = t.id
      AND trs.user_id = ${userId}::uuid
    LEFT JOIN "messages" m
      ON m.thread_id = t.id
      AND (m.user_id IS NULL OR m.user_id <> ${userId}::uuid)
    LEFT JOIN "message_conversation_read_states" mcrs
      ON mcrs.user_id = ${userId}::uuid
      AND mcrs.root_message_id = COALESCE(m.root_message_id, m.id)
    WHERE ${threadFilter}
    GROUP BY t.id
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
): Promise<Map<string, number>> => {
  if (threadIds.length === 0) {
    return new Map()
  }
  return loadUnreadCounts(
    prisma,
    Prisma.sql`t.id IN (${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))})`,
    userId,
  )
}

/**
 * Everything unread in a channel, across every thread of it.
 *
 * A conversation is a thread in the room, so the sidebar's badge counts the
 * room and not only its General thread — otherwise a job an agent is doing
 * inside a conversation makes no mark anywhere a person looks. Thread
 * visibility *is* channel visibility (`buildViewerThreadWhere`), so a viewer
 * who can see the channel can see all of its threads and no further filter is
 * owed here.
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
  const counts = await loadUnreadCounts(
    prisma,
    Prisma.sql`t.channel_id = ${channelId}::uuid`,
    userId,
  )
  let total = 0
  for (const count of counts.values()) total += count
  return total
}

// Last activity per thread: `MAX(created_at)` over the thread's messages, the
// honest source for "when did this room last say anything". It is deliberately
// a *separate* aggregate from loadUnreadCountsByThread — that query walks only
// the unread tail (its predicates live in the JOIN's ON clause for exactly that
// reason), and folding a full-history MAX into it would make it scan work it
// currently avoids. Here the messages (thread_id, created_at) index serves each
// group from its tail. Tombstoned messages still count, matching the unread
// computation: a deleted message is an event the room saw.
export const loadLastMessageAtByThread = async (
  prisma: PrismaClient,
  threadIds: string[],
): Promise<Map<string, string>> => {
  if (threadIds.length === 0) {
    return new Map()
  }

  const rows = await prisma.$queryRaw<ThreadLastMessageRow[]>(Prisma.sql`
    SELECT
      m.thread_id AS thread_id,
      MAX(m.created_at) AS last_message_at
    FROM "messages" m
    WHERE m.thread_id IN (${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))})
    GROUP BY m.thread_id
  `)

  const activity = new Map<string, string>()
  for (const row of rows) {
    if (row.last_message_at) {
      activity.set(row.thread_id, row.last_message_at.toISOString())
    }
  }
  return activity
}

// The same aggregate one level up: `MAX(created_at)` per *channel*, across
// every thread in it. Same shape and the same ISO-8601 contract as
// `loadLastMessageAtByThread`, so a caller can hand either straight to a sort.
//
// It exists because "which room did this person last talk to this agent in" is
// a question about rooms, and answering it by selecting each candidate's
// threads and scoring them in memory fetches a set bounded by nothing — one
// row per thread of up to `AGENT_CONVERSATION_CANDIDATE_LIMIT` channels. One
// grouped query is a fixed cost whatever a room's thread count is. Tombstoned
// messages are excluded here (a deleted message is not activity a room should
// be ranked by); the per-thread aggregate counts them, matching its own unread
// computation.
export const loadLastMessageAtByChannel = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  channelIds: string[],
): Promise<Map<string, string>> => {
  if (channelIds.length === 0) {
    return new Map()
  }

  const rows = await prisma.$queryRaw<ChannelLastMessageRow[]>(Prisma.sql`
    SELECT
      t.channel_id AS channel_id,
      MAX(m.created_at) AS last_message_at
    FROM "messages" m
    JOIN "threads" t ON t.id = m.thread_id
    WHERE t.channel_id IN (${Prisma.join(channelIds.map((channelId) => Prisma.sql`${channelId}::uuid`))})
      AND m.deleted_at IS NULL
    GROUP BY t.channel_id
  `)

  const activity = new Map<string, string>()
  for (const row of rows) {
    if (row.last_message_at) {
      activity.set(row.channel_id, row.last_message_at.toISOString())
    }
  }
  return activity
}

/**
 * The channel's own General thread — `agent_id IS NULL`, always.
 *
 * The pin is load-bearing now that a channel can hold many threads: a
 * conversation started before the room's General row was ever materialised
 * would otherwise be the oldest thread in the channel and become its
 * `defaultThreadId`, which is the room's feed for everybody.
 */
export const ensureDefaultThread = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  channelId: string,
): Promise<string> => {
  const existingThread = await prisma.thread.findFirst({
    where: { agentId: null, channelId },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })

  if (existingThread) {
    return existingThread.id
  }

  try {
    const thread = await prisma.thread.create({
      data: { channelId, title: 'General' },
    })
    return thread.id
  } catch {
    const fallback = await prisma.thread.findFirst({
      where: { agentId: null, channelId },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })
    if (!fallback) {
      throw new Error(`Failed to create or find default thread for channel ${channelId}`)
    }
    return fallback.id
  }
}

export const mapChannelRecord = async (
  prisma: PrismaClient,
  channel: ChannelWithProject,
  userId?: string,
  /**
   * See `ChannelModifier.isOrganizationAdmin`: the caller's verified role.
   * Agent binding management now admits owner or admin, so this passes
   * `isOrganizationAdmin`; omitted, it is read from the membership row, so a
   * caller that has it saves a query rather than deciding the answer.
   */
  viewer: { isOrganizationAdmin?: boolean; actorContext?: AuthorizedActionContext } = {},
): Promise<ChannelRecord> => {
  const defaultThreadId = await ensureDefaultThread(prisma, channel.id)
  const unreadCount = userId
    ? await loadChannelUnreadCount(prisma, channel.id, userId)
    : 0
  // Every emission of a channel record carries lastMessageAt, not just the list
  // read: single-channel reads and post-mutation responses flow through here
  // too, and the admin patches its cached channel list in place from those
  // responses — a record without the field would blank a row's recency the
  // moment anyone renamed or joined a channel.
  const lastMessageAt =
    (await loadLastMessageAtByThread(prisma, [defaultThreadId])).get(defaultThreadId) ?? null
  const [team, project] = await Promise.all([
    channel.team ?? prisma.team.findUniqueOrThrow({
      where: { id: channel.teamId },
      select: { name: true, externalTeamId: true },
    }),
    channel.project ?? prisma.project.findUniqueOrThrow({
      where: { id: channel.projectId },
      select: { channelRoot: true, id: true, name: true },
    }),
  ])
  // A single-record mapping, so one extra lookup here is not the N+1 a list
  // read would be — `listChannelsForUser` computes this batched instead of
  // calling through this function per row.
  const viewerIsMember = userId
    ? (await prisma.channelMember.count({
        where: { channelId: channel.id, userId },
      })) > 0
    : false
  const viewerCanManage = userId
    ? (await canModifyChannel(prisma, {
        channelId: channel.id,
        isOrganizationAdmin: viewer.isOrganizationAdmin,
        organizationId: channel.organizationId,
        userId,
      })) !== null
    : false

  // Placing an agent is owner-or-admin standing, so it is its own answer
  // rather than a reading of `viewerCanManage` — which is any member of the
  // channel and would draw the control for everyone the binding routes refuse.
  const viewerCanManageAgents = userId
    ? await canManageChannelAgents(prisma, {
        channel: {
          organizationId: channel.organizationId,
          systemChannelType: channel.systemChannelType ?? null,
          type: channel.type,
        },
        isOrganizationAdmin: viewer.isOrganizationAdmin,
        userId,
      })
    : false

  const [organization, localOrgMember, localTeamMember] = userId
    ? await Promise.all([
      prisma.organization.findUnique({
        where: { id: channel.organizationId }, select: { externalOrgId: true },
      }),
      viewer.isOrganizationAdmin === undefined
        ? prisma.organizationMember.findUnique({
          where: { organizationId_userId: { organizationId: channel.organizationId, userId } },
          select: { role: true },
        })
        : Promise.resolve(null),
      prisma.teamMember.findUnique({
        where: { teamId_userId: { teamId: channel.teamId, userId } },
        select: { role: true },
      }),
    ])
    : [null, null, null]
  const viewerCanConfigureAnnouncements = Boolean(userId) && isAnnouncementAdministrator({
    channelType: channel.type,
    systemChannelType: channel.systemChannelType,
    isOrganizationAdmin: viewer.isOrganizationAdmin ?? (
      !organization?.externalOrgId && isAdminRole(localOrgMember?.role)
    ),
    externalOrgId: organization?.externalOrgId ?? null,
    externalTeamId: team.externalTeamId ?? null,
    uoaTeamRoles: viewer.actorContext?.actionContext.uoaTeamRoles,
    localTeamRole: localTeamMember?.role,
  })

  return {
    defaultThreadId: parseThreadId(defaultThreadId),
    id: parseChannelId(channel.id),
    label: channel.label,
    slug: channel.slug,
    type: channel.type,
    systemChannelType: channel.systemChannelType ?? undefined,
    dmUserId: resolveDmUserId(channel, userId),
    isGroupDm: isGroupDm(channel),
    visibility: channel.visibility,
    adminOnlyPosting: channel.adminOnlyPosting,
    mandatoryAnnouncements: channel.mandatoryAnnouncements,
    organizationId: parseOrganizationId(channel.organizationId),
    scope: project.channelRoot ? 'standalone' : 'project',
    projectId: parseProjectId(project.id),
    projectName: project.name,
    teamId: parseTeamId(channel.teamId),
    teamName: team.name,
    unreadCount,
    lastMessageAt,
    topic: channel.topic ?? null,
    description: channel.description ?? null,
    decisionPolicy: ChannelDecisionPolicySchema.nullable().parse(channel.decisionPolicy ?? null),
    archivedAt: channel.archivedAt?.toISOString() ?? null,
    viewerIsMember,
    viewerCanManage,
    viewerCanManageAgents,
    viewerCanConfigureAnnouncements,
    viewerCanPost: viewerIsMember && (!channel.adminOnlyPosting || viewerCanConfigureAnnouncements),
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
  }
}
