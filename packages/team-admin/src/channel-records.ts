import { Prisma } from '@prisma/client'
import type { Channel, ChannelMember, MemberRole, PrismaClient } from '@prisma/client'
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
import { feedVisibleMessageSql } from './feed-visible-message.js'
import { loadChannelUnreadCount } from './message-unread.js'
import { roomCountedThreadSql } from './room-counted-thread.js'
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

/**
 * The project a room says it is in. A direct chat belongs to its people: its row
 * sits in the team's home project, which a guest may not be in, so that
 * project's name is never sent.
 */
export const roomProjectName = (
  channel: Pick<Channel, 'type'>,
  project: { channelRoot: boolean; name: string } | null | undefined,
): string | null =>
  channel.type === 'dm' && project && !project.channelRoot ? 'Direct messages' : project?.name ?? null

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
// history while unread counts apply each root's cursor. Only what the feed
// draws is activity (`feedVisibleMessageSql`): a hidden kickoff of a check
// that found nothing must not lift a conversation, and a deleted message is
// gone from the feed (docs/plans/2026-12-17-agent-conversation-organisation.md
// → "Seen when it first speaks").
//
// One newest-first probe per thread on `messages_thread_id_created_at_id_keyset_idx`
// (`LIMIT 1` inside a LATERAL), stepping over the few hidden rows above the
// newest visible one. Every channel-list load asks this for every
// thread of every visible room.
export const loadLastMessageAtByThread = async (
  prisma: PrismaClient,
  threadIds: string[],
  options: { roomCountedOnly?: boolean } = {},
): Promise<Map<string, string>> => {
  if (threadIds.length === 0) {
    return new Map()
  }

  const rows = options.roomCountedOnly
    ? await prisma.$queryRaw<ThreadLastMessageRow[]>(Prisma.sql`
        SELECT t.id AS thread_id, latest.created_at AS last_message_at
        FROM "threads" t
        CROSS JOIN LATERAL (
          SELECT m.created_at
          FROM "messages" m
          WHERE m.thread_id = t.id AND ${feedVisibleMessageSql('m')}
          ORDER BY m.created_at DESC, m.id DESC
          LIMIT 1
        ) latest
        WHERE t.id = ANY(ARRAY[${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))}])
          AND ${roomCountedThreadSql('t')}
      `)
    : await prisma.$queryRaw<ThreadLastMessageRow[]>(Prisma.sql`
        SELECT t.id AS thread_id, latest.created_at AS last_message_at
        FROM unnest(ARRAY[${Prisma.join(threadIds.map((threadId) => Prisma.sql`${threadId}::uuid`))}]) AS t(id)
        CROSS JOIN LATERAL (
          SELECT m.created_at
          FROM "messages" m
          WHERE m.thread_id = t.id AND ${feedVisibleMessageSql('m')}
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
// grouped query is a fixed cost whatever a room's thread count is. The same
// feed-visible rule as per thread, over the threads that count towards the
// room (`roomCountedThreadSql`: not an agent DM's workspaces).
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
      AND ${feedVisibleMessageSql('m')}
      AND ${roomCountedThreadSql('t')}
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
  viewer: {
    isOrganizationAdmin?: boolean
    actorContext?: AuthorizedActionContext
    label?: string | null
    teamName?: string | null
    prefetched?: {
      defaultThreadId?: string
      unreadCount?: number
      lastMessageAt?: string | null
      channelMember?: Pick<ChannelMember, 'role' | 'muted' | 'startWithLatestConversation'> | null
      externalOrgId?: string | null
      localTeamRole?: MemberRole | null
    }
  } = {},
): Promise<ChannelRecord> => {
  const prefetched = viewer.prefetched
  const [
    defaultThreadId,
    unreadCount,
    team,
    project,
    channelMember,
    organization,
    localOrgMember,
    localTeamMember,
  ] = await Promise.all([
    prefetched?.defaultThreadId !== undefined
      ? Promise.resolve(prefetched.defaultThreadId)
      : channel.dashboardId
        ? prisma.thread.findFirstOrThrow({ where: { channelId: channel.id }, orderBy: { createdAt: 'asc' }, select: { id: true } }).then((t) => t.id)
        : ensureDefaultThread(prisma, channel.id),
    prefetched?.unreadCount !== undefined
      ? Promise.resolve(prefetched.unreadCount)
      : userId
        ? loadChannelUnreadCount(prisma, channel.id, userId)
        : Promise.resolve(0),
    channel.team ?? prisma.team.findUniqueOrThrow({
      where: { id: channel.teamId },
      select: { name: true, externalTeamId: true },
    }),
    channel.projectId ? channel.project ?? prisma.project.findUniqueOrThrow({
      where: { id: channel.projectId },
      select: { channelRoot: true, id: true, name: true, archivedAt: true },
    }) : Promise.resolve(null),
    prefetched && 'channelMember' in prefetched
      ? Promise.resolve(prefetched.channelMember ?? null)
      : userId
        ? prisma.channelMember.findUnique({
            where: { channelId_userId: { channelId: channel.id, userId } },
            select: { role: true, muted: true, startWithLatestConversation: true },
          })
        : Promise.resolve(null),
    prefetched && 'externalOrgId' in prefetched
      ? Promise.resolve({ externalOrgId: prefetched.externalOrgId ?? null })
      : userId
        ? prisma.organization.findUnique({
            where: { id: channel.organizationId }, select: { externalOrgId: true },
          })
        : Promise.resolve(null),
    userId && viewer.isOrganizationAdmin === undefined
      ? prisma.organizationMember.findUnique({
          where: { organizationId_userId: { organizationId: channel.organizationId, userId } },
          select: { role: true },
        })
      : Promise.resolve(null),
    prefetched && 'localTeamRole' in prefetched
      ? Promise.resolve(prefetched.localTeamRole ? { role: prefetched.localTeamRole } : null)
      : userId
        ? prisma.teamMember.findUnique({
            where: { teamId_userId: { teamId: channel.teamId, userId } },
            select: { role: true },
          })
        : Promise.resolve(null),
  ])
  // Every emission of a channel record carries lastMessageAt, not just the list
  // read: single-channel reads and post-mutation responses flow through here
  // too, and the admin patches its cached channel list in place from those
  // responses — a record without the field would blank a row's recency the
  // moment anyone renamed or joined a channel.
  const lastMessageAt = prefetched && 'lastMessageAt' in prefetched
    ? (prefetched.lastMessageAt ?? null)
    : (await loadLastMessageAtByThread(prisma, [defaultThreadId])).get(defaultThreadId) ?? null
  const viewerIsMember = channelMember !== null
  const viewerIsOrgAdmin = viewer.isOrganizationAdmin ?? isAdminRole(localOrgMember?.role)
  const viewerCanManage = Boolean(userId)
    && !channel.deletedAt
    && !project?.archivedAt
    && !channel.systemChannelType
    && !channel.dashboardId
    && (channel.type === 'dm'
      ? viewerIsMember && (viewerIsOrgAdmin || isAdminRole(channelMember?.role) || isAdminRole(localTeamMember?.role))
      : viewerIsMember || (viewerIsOrgAdmin && channel.type === 'standard' && !isGroupDm(channel)))
  const viewerCanManageAgents = Boolean(userId)
    && !channel.systemChannelType
    && channel.type === 'standard'
    && viewerIsOrgAdmin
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
    label: viewer.label?.trim() || channel.label,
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
    projectName: roomProjectName(channel, project),
    teamId: parseTeamId(channel.teamId),
    teamName: team.externalTeamId ? viewer.teamName ?? null : team.name,
    unreadCount,
    lastMessageAt,
    topic: channel.topic ?? null,
    description: channel.description ?? null,
    decisionPolicy: ChannelDecisionPolicySchema.nullable().parse(channel.decisionPolicy ?? null),
    archivedAt: channel.archivedAt?.toISOString() ?? null,
    memberRole: channelMember?.role ?? null,
    muted: channelMember?.muted ?? false,
    startWithLatestConversation: channelMember?.startWithLatestConversation ?? false,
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
