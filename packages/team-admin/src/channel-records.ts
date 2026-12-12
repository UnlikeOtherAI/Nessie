import { Prisma } from '@prisma/client'
import type { Channel, PrismaClient } from '@prisma/client'
import {
  ChannelDecisionPolicySchema,
  isAdminRole,
  isGroupDmKey,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseThreadId,
  parseUserId,
  isPrivateAgentHomeKey,
  personDmParticipantIds,
} from '@nessie/schemas'
import type { AuthorizedActionContext, ChannelRecord } from '@nessie/schemas'

import { isAnnouncementAdministrator } from './channel-announcement-authority.js'
import { canManageChannelAgents } from './channel-agent-authority.js'
import { canModifyChannel } from './resource-authority.js'
import { loadChannelUnreadCount } from './message-unread.js'
export { loadChannelUnreadCount, loadUnreadCountsByThread } from './message-unread.js'

type ChannelWithProject = Channel & {
  project?: {
    archivedAt?: Date | null
    channelRoot: boolean
    id: string
    name: string
  } | null
  team?: {
    name: string | null
    externalTeamId?: string | null
  }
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
  teamName: string | null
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
  if (isPrivateAgentHomeKey(channel.dmKey)) {
    return null
  }

  const participantIds = personDmParticipantIds(channel.dmKey)
  if (!participantIds) {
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
  && isGroupDmKey(channel.dmKey)

// Shared include so create/upsert sites return the channel's explicit project
// and team in one query — mapChannelRecord then never needs a follow-up lookup.
export const channelTeamInclude = {
  project: {
    select: { channelRoot: true, id: true, name: true, archivedAt: true },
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
      externalTeamId: true,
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
    teamName: team.externalTeamId ? null : team.name,
  }
}

// Last activity per thread: the newest message's `created_at`, the honest
// source for "when did this room last say anything". It is deliberately a
// *separate* read from loadUnreadCountsByThread: recency includes the entire
// history while unread counts apply each root's cursor. Tombstoned messages
// still count for recency: deletion does not undo activity.
//
// One newest-first probe per thread on `messages_thread_id_created_at_id_keyset_idx`
// (`LIMIT 1` inside a LATERAL), so the cost is the number of threads, never
// the number of messages in them. Every channel-list load asks this for every
// thread of every visible room.
export const loadLastMessageAtByThread = async (
  prisma: PrismaClient,
  threadIds: string[],
): Promise<Map<string, string>> => {
  if (threadIds.length === 0) {
    return new Map()
  }

  const rows = await prisma.$queryRaw<ThreadLastMessageRow[]>(Prisma.sql`
    SELECT t.id AS thread_id, latest.created_at AS last_message_at
    FROM unnest(ARRAY[${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))}]) AS t(id)
    CROSS JOIN LATERAL (
      SELECT m.created_at
      FROM "messages" m
      WHERE m.thread_id = t.id
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) latest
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
// be ranked by); the per-thread aggregate retains them for recency.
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
  const first = {
    where: { channelId, OR: [{ agentId: null }, { channel: { dashboardId: { not: null } } }] },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  } satisfies Prisma.ThreadFindFirstArgs
  const existing = await prisma.thread.findFirst(first)
  if (existing) return existing.id

  // Two first visits can reach the same empty channel before either creates its feed.
  const initialize = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(
      hashtextextended(${`default-thread:${channelId}`}, 0)
    )`
    const thread = await tx.thread.findFirst(first) ?? await tx.thread.create({
      data: { channelId, title: 'General' }, select: { id: true },
    })
    return thread.id
  }
  return '$transaction' in prisma ? prisma.$transaction(initialize) : initialize(prisma)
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
  viewer: { isOrganizationAdmin?: boolean; actorContext?: AuthorizedActionContext; teamName?: string | null } = {},
): Promise<ChannelRecord> => {
  const defaultThreadId = channel.dashboardId
    ? (await prisma.thread.findFirstOrThrow({ where: { channelId: channel.id }, orderBy: { createdAt: 'asc' } })).id
    : await ensureDefaultThread(prisma, channel.id)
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
    channel.projectId ? channel.project ?? prisma.project.findUniqueOrThrow({
      where: { id: channel.projectId },
      select: { channelRoot: true, id: true, name: true, archivedAt: true },
    }) : null,
  ])
  // A single-record mapping, so one extra lookup here is not the N+1 a list
  // read would be — `listChannelsForUser` computes this batched instead of
  // calling through this function per row.
  const viewerIsMember = userId
    ? (await prisma.channelMember.count({
        where: { channelId: channel.id, userId },
      })) > 0
    : false
  // The caller already reached this channel, so the team asked here is the
  // channel's own: its row names the team of its project.
  const viewerCanManage = userId
    ? (await canModifyChannel(prisma, {
        channelId: channel.id,
        isOrganizationAdmin: viewer.isOrganizationAdmin,
        organizationId: channel.organizationId,
        teamId: channel.teamId,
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
    dashboardId: channel.dashboardId,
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
    scope: channel.systemChannelType === 'client_channel' ? 'clients' : project?.channelRoot ? 'standalone' : 'project',
    projectId: project ? parseProjectId(project.id) : null,
    projectName: project?.name ?? null,
    teamId: parseTeamId(channel.teamId),
    teamName: team.externalTeamId ? viewer.teamName ?? null : team.name,
    unreadCount,
    lastMessageAt,
    topic: channel.topic ?? null,
    description: channel.description ?? null,
    decisionPolicy: ChannelDecisionPolicySchema.nullable().parse(channel.decisionPolicy ?? null),
    archivedAt: channel.archivedAt?.toISOString() ?? null,
    viewerIsMember: Boolean(channel.dashboardId) || viewerIsMember,
    viewerCanManage: !project?.archivedAt && viewerCanManage,
    viewerCanManageAgents: !project?.archivedAt && !channel.dashboardId && viewerCanManageAgents,
    viewerCanConfigureAnnouncements: !project?.archivedAt && viewerCanConfigureAnnouncements,
    viewerCanPost: !project?.archivedAt && (Boolean(channel.dashboardId)
      || (viewerIsMember && (!channel.adminOnlyPosting || viewerCanConfigureAnnouncements))),
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
  }
}
