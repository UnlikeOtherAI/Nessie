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
import { currentAdmittedTeamScope } from '@nessie/db'
import { freshTeamAuthority, readCurrentTeamDescriptor } from '@nessie/runtime'

import { isAnnouncementAdministrator } from './channel-announcement-authority.js'
import { canManageChannelAgents } from './channel-agent-authority.js'
import { isPrivateAgentHomeDmKey } from './private-agent-home-key.js'
import { canModifyChannel } from './resource-authority.js'
import { loadChannelUnreadCount } from './message-unread.js'
export { loadChannelUnreadCount, loadUnreadCountsByThread } from './message-unread.js'

type ChannelWithProject = Channel & {
  project?: {
    channelRoot: boolean
    id: string
    name: string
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

// Product placement is readable under the original Team's content admission.
// Human hierarchy labels come from the live Team descriptor, never a Team join.
export const channelTeamInclude = {
  project: {
    select: { channelRoot: true, id: true, name: true },
  },
} satisfies Prisma.ChannelInclude

export const loadTeamProjectScope = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string
  },
): Promise<TeamProjectScope | null> => {
  const scope = currentAdmittedTeamScope()
  if (!scope || scope.organizationId !== input.organizationId || scope.teamId !== input.teamId) return null
  const project = await prisma.project.findFirst({
    where: { organizationId: scope.organizationId, teamId: scope.teamId, channelRoot: true, deletedAt: null },
    select: { id: true, name: true },
  })
  if (!project) return null
  const team = await readCurrentTeamDescriptor()
  return { projectId: project.id, projectName: project.name, teamName: team.name }
}

// Last activity per thread: `MAX(created_at)` over the thread's messages, the
// honest source for "when did this room last say anything". It is deliberately
// a *separate* aggregate from loadUnreadCountsByThread: recency includes the
// entire history while unread counts apply each root's cursor. Tombstoned
// messages still count for recency: deletion does not undo activity.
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
  _viewer: { isOrganizationAdmin?: boolean; actorContext?: AuthorizedActionContext } = {},
): Promise<ChannelRecord> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== channel.organizationId || authority.scope.teamId !== channel.teamId
    || (userId && authority.scope.principalId !== userId)) throw new Error('CHANNEL_ORIGINAL_TEAM_REQUIRED')
  const isOrganizationAdmin = isAdminRole(authority.organizationRole)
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
    readCurrentTeamDescriptor(),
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
        isOrganizationAdmin,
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
        isOrganizationAdmin,
        userId,
      })
    : false

  const viewerCanConfigureAnnouncements = Boolean(userId) && isAnnouncementAdministrator({
    channelType: channel.type,
    systemChannelType: channel.systemChannelType,
    isOrganizationAdmin: isAdminRole(authority.organizationRole),
    externalOrgId: team.externalOrgId,
    externalTeamId: team.externalTeamId ?? null,
    uoaTeamRoles: team.externalTeamId && authority.teamRole ? { [team.externalTeamId]: authority.teamRole } : undefined,
    localTeamRole: authority.teamRole,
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
