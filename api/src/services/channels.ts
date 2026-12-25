import { isCurrentTeamParticipant, lockParticipationChannel } from './channel-participation.js'
import {
  formatGroupDmLabel,
  GROUP_DM_PLACEHOLDER_LABEL,
  groupDmParticipants,
  shouldHydrateGroupDmLabel,
  type GroupDmParticipants,
} from './channel-dm-labels.js'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { readCurrentUoaTeamDirectory } from './uoa-directory-refresh.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import {
  ChannelDecisionPolicySchema,
  isAdminRole,
  type AuthorizedActionContext,
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseThreadId,
  parseUserId,
} from '@nessie/schemas'
import type { ChannelRecord, PersonalAssistantPresenceParticipant } from '../contracts/team.js'
import {
  canModifyChannel,
  ChannelAnnouncementPolicyError,
  channelTeamInclude,
  ChannelSlugConflictError,
  ChannelValidationError,
  createChannelForUser,
  deleteChannel,
  ensureDefaultThread,
  loadLastMessageAtByThread,
  loadUnreadCountsByThread,
  mapChannelRecord,
  isAnnouncementAdministrator,
  isGroupDm,
  resolveDmUserId,
  roomProjectName,
  setChannelArchived,
  updateChannel,
  UoaRosterIdentityError,
  type LivePersonDisplayResolver,
} from '@nessie/team-admin'
import { loadRoomCountedThreadIds } from '@nessie/team-admin/feed-visibility'

// Channel creation, the manage check, and the writes it gates are shared with
// the worker (the assistant's `channel_create` / `channel_update` /
// `channel_archive` tools); the routes keep importing them from here.
export {
  canModifyChannel,
  ChannelAnnouncementPolicyError,
  ChannelSlugConflictError,
  ChannelValidationError,
  createChannelForUser,
  deleteChannel,
  setChannelArchived,
  updateChannel,
}

/**
 * The rooms the sidebar lists for a person, as one `where`.
 *
 * `selectedTeamId` is the session's team and bounds the list: a public
 * channel is public within its own team. `teamId` is the caller's optional
 * `?teamId` narrowing inside that, never a replacement for it. The channel
 * list and the unread direct-message inbox both read through this, so the
 * inbox can never show a DM the list would not.
 */
export const buildChannelListWhere = (
  userId: string,
  organizationId: string,
  scope: { selectedTeamId: string; teamId?: string },
  includeArchived = false,
): Prisma.ChannelWhereInput => {
  const where: Prisma.ChannelWhereInput = {
    organizationId,
    // Soft-deleted channels never list, not even with `includeArchived`.
    deletedAt: null,
    dashboardId: null,
    AND: [channelInTeamWhere(scope.selectedTeamId, userId), { OR: [
      { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
    ] }],
    OR: [
      { visibility: 'public' },
      { members: { some: { userId } } },
    ],
  }
  if (scope.teamId) {
    where.teamId = scope.teamId
  }
  if (!includeArchived) {
    where.archivedAt = null
  }
  return where
}

export const listChannelsForUser = async (
  prisma: PrismaClient,
  userId: string,
  organizationId: string,
  /** See `buildChannelListWhere`. */
  scope: { selectedTeamId: string; teamId?: string },
  includeArchived = false,
  /**
   * The caller's verified organisation owner/admin standing
   * (`isAdminActor(actorContext)`). Omitted only by callers with no request
   * role, which fall back to the `OrganizationMember` row.
   */
  viewer: { isOrganizationAdmin?: boolean; actorContext?: AuthorizedActionContext;
    personDisplays?:LivePersonDisplayResolver;uoaAssuranceResolver?:UoaAssuranceResolver } = {},
): Promise<ChannelRecord[]> => {
  const channels = await prisma.channel.findMany({
    where: buildChannelListWhere(userId, organizationId, scope, includeArchived),
    orderBy: { createdAt: 'asc' },
    include: {
      // The room's General thread, and every thread of it.
      //
      // `defaultThreadId` is the General row and nothing else — pinned on
      // `agentId: null` so a conversation started before the room's General
      // thread was materialised can never become the room's feed. The full set
      // is what the unread badge counts: a conversation is a thread in this
      // room, and something new inside one still has to say so in the sidebar.
      threads: {
        orderBy: { createdAt: 'asc' },
        select: { agentId: true, id: true },
      },
      members: {
        where: { userId },
        select: { role: true, muted: true, startWithLatestConversation: true },
        take: 1,
      },
      // A PA presence is a binding-level participant, not an agent the caller
      // can inspect. Keep the read to its explicit display projection inputs.
      agentBindings: {
        where: {
          principalUserId: { not: null },
          agent: { agentKind: 'personal_assistant' },
        },
        // Participants are rendered in this order, so it has to be the same
        // order every read. Unordered, Postgres is free to return the rows
        // however it likes and the channel's PA list reshuffles between
        // requests; the id breaks the ties two presences created in the same
        // millisecond would otherwise leave open.
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          agentId: true,
          id: true,
          principalUserId: true,
          agent: { select: { avatarAttachmentId: true } },
        },
      },
      project: {
        select: { channelRoot: true, id: true, name: true, archivedAt: true },
      },
      team: {
        select: { name: true, externalTeamId: true },
      },
    },
  })

  const needsThread = channels.filter(
    (channel) => !channel.threads.some((thread) => !thread.agentId),
  )
  if (needsThread.length > 0) {
    await prisma.thread.createMany({
      data: needsThread.map((channel) => ({ channelId: channel.id, title: 'General' })),
      skipDuplicates: true,
    })

    const createdThreads = await prisma.thread.findMany({
      where: { agentId: null, channelId: { in: needsThread.map((channel) => channel.id) } },
      orderBy: { createdAt: 'asc' },
      distinct: ['channelId'],
      select: { agentId: true, id: true, channelId: true },
    })
    const threadMap = new Map(createdThreads.map((thread) => [thread.channelId, thread.id]))
    for (const channel of needsThread) {
      const threadId = threadMap.get(channel.id)
      channel.threads = [
        { agentId: null, id: threadId ?? await ensureDefaultThread(prisma, channel.id) },
        ...channel.threads,
      ]
    }
  }

  channels.sort((left, right) => {
    const leftPriority = left.systemChannelType === 'personal_assistant' ? 0 : 1
    const rightPriority = right.systemChannelType === 'personal_assistant' ? 0 : 1
    return leftPriority - rightPriority || left.createdAt.getTime() - right.createdAt.getTime()
  })

  const defaultThreadIdByChannel = new Map(
    channels.map((channel) => [
      channel.id,
      (channel.threads.find((thread) => !thread.agentId) ?? channel.threads[0]!).id,
    ]),
  )
  const allThreadIds = channels.flatMap((channel) => channel.threads.map((thread) => thread.id))
  const teamIds = [...new Set(channels.map((channel) => channel.teamId))]
  const dmUserIdByChannelId = new Map<string, ReturnType<typeof resolveDmUserId>>()
  const dmUserIds: string[] = []
  const groupParticipantsByChannelId = new Map<string, GroupDmParticipants>()
  const groupDmUserIds: string[] = []
  const groupDmAgentIds: string[] = []
  for (const channel of channels) {
    const dmUserId = resolveDmUserId(channel, userId)
    dmUserIdByChannelId.set(channel.id, dmUserId)
    if (dmUserId) {
      dmUserIds.push(dmUserId)
      continue
    }
    const participants = groupDmParticipants({
      dmKey: channel.dmKey,
      systemChannelType: channel.systemChannelType,
      type: channel.type,
    }, userId)
    if (!participants) continue
    groupParticipantsByChannelId.set(channel.id, participants)
    groupDmUserIds.push(...participants.otherUserIds)
    if (channel.label === GROUP_DM_PLACEHOLDER_LABEL || viewer.personDisplays) {
      groupDmAgentIds.push(...participants.agentIds)
    }
  }
  const principalUserIds = [...new Set(
    channels.flatMap((channel) =>
      (channel.agentBindings ?? []).flatMap((binding) =>
        binding.principalUserId ? [binding.principalUserId] : [])),
  )]
  if (principalUserIds.length && !viewer.personDisplays) {
    throw new UoaRosterIdentityError('The application identity display reader is unavailable.')
  }
  const personDisplayUserIds = [...new Set([...principalUserIds, ...dmUserIds, ...groupDmUserIds])]
  const uniqueGroupDmAgentIds = [...new Set(groupDmAgentIds)]

  // Only the two message aggregates need to wait for workspace exclusion.
  // Directory, display and permission reads can start with the channel list.
  const activity = loadRoomCountedThreadIds(prisma, allThreadIds).then(async (roomCountedThreadIds) => {
    const ids = allThreadIds.filter(id => roomCountedThreadIds.has(id))
    const [unreadCountsByThread, lastMessageAtByThread] = await Promise.all([
      loadUnreadCountsByThread(prisma, ids, userId),
      loadLastMessageAtByThread(prisma, ids),
    ])
    return { roomCountedThreadIds, unreadCountsByThread, lastMessageAtByThread }
  })
  const [
    { roomCountedThreadIds, unreadCountsByThread, lastMessageAtByThread },
    organization,
    viewerOrgMember,
    viewerTeamMembers,
    principalPeople,
    hierarchy,
    groupAgents,
  ] = await Promise.all([
    activity,
    prisma.organization.findUnique({
      where: { id: organizationId }, select: { externalOrgId: true },
    }),
    viewer.isOrganizationAdmin !== undefined
      ? Promise.resolve(null)
      : prisma.organizationMember.findFirst({
        where: { organizationId, userId },
        select: { role: true },
      }),
    teamIds.length === 0
      ? Promise.resolve([])
      : prisma.teamMember.findMany({
        where: { userId, teamId: { in: teamIds } },
        select: { role: true, teamId: true },
      }),
    personDisplayUserIds.length > 0 && viewer.personDisplays
      ? viewer.personDisplays.resolve(prisma, {
        organizationId,
        teamId: scope.selectedTeamId,
        userIds: personDisplayUserIds,
        identity: viewer.actorContext?.actionContext.uoaIdentity,
      })
      : Promise.resolve([]),
    viewer.actorContext?.actionContext.uoaIdentity
      ? readCurrentUoaTeamDirectory(
        viewer.actorContext.actionContext.uoaIdentity,
        { assuranceResolver: viewer.uoaAssuranceResolver },
      )
      : Promise.resolve(null),
    uniqueGroupDmAgentIds.length > 0
      ? prisma.agent.findMany({
        where: { id: { in: uniqueGroupDmAgentIds }, agentKind: { not: 'personal_assistant' } },
        select: { id: true, name: true },
      })
      : Promise.resolve([]),
  ])

  // A room's recency is its newest message in any thread, as its unread badge
  // is every thread's: an agent DM whose talk is all in conversations would
  // otherwise read as never used and drop out of Direct messages the moment
  // its reader left it. Every thread is readable by the room's audience, so
  // the instant says nothing the badge does not. ISO strings compare in order.
  //
  // An agent DM's workspace threads (ticket work, document review, event
  // subjects) are left out of both: their news reaches the DM under its card
  // (`roomCountedThreadSql`, "One place counts").
  const roomThreadsOf = (channel: (typeof channels)[number]) =>
    channel.threads.filter((thread) => roomCountedThreadIds.has(thread.id))
  const lastMessageAtOf = (channel: (typeof channels)[number]): string | null =>
    roomThreadsOf(channel).reduce<string | null>((latest, thread) => {
      const at = lastMessageAtByThread.get(thread.id)
      return at && (!latest || at > latest) ? at : latest
    }, null)

  // `viewerCanManage` mirrors `canModifyChannel` (`@nessie/team-admin`), batched
  // rather than looked up per row: the viewer's channel membership is already
  // loaded above, so only the organisation role (one row for this viewer) and
  // — for the direct messages on this page, which keep their own rule — the
  // team roles across their distinct teams are fetched, once each, instead of
  // once per channel.
  const viewerIsOrgAdmin = viewer.isOrganizationAdmin ?? (
    !organization?.externalOrgId && isAdminRole(viewerOrgMember?.role)
  )
  const viewerTeamRoleByTeamId = new Map(
    viewerTeamMembers.map((teamMember) => [teamMember.teamId, teamMember.role]),
  )
  const viewerMayModify = (channel: (typeof channels)[number]): boolean => {
    if (channel.systemChannelType) return false
    const isParticipant = channel.members[0] !== undefined
    const channelRole = channel.members[0]?.role
    if (channel.type === 'dm') {
      // Participation first: nobody outside a DM manages it.
      if (!isParticipant) return false
      return viewerIsOrgAdmin
        || isAdminRole(channelRole)
        || isAdminRole(viewerTeamRoleByTeamId.get(channel.teamId))
    }
    if (isParticipant) return true
    // Management is not participation: an organisation admin may rename,
    // archive and re-member any standard non-system room without joining it.
    // Stated in full rather than leaning on this list's `where` clause, so it
    // gives the same answer as `canModifyChannel` if the query ever widens.
    return viewerIsOrgAdmin && channel.type === 'standard'
  }
  const viewerMayConfigureAnnouncements = (channel: (typeof channels)[number]): boolean =>
    isAnnouncementAdministrator({
      channelType: channel.type,
      systemChannelType: channel.systemChannelType,
      isOrganizationAdmin: viewerIsOrgAdmin,
      externalOrgId: organization?.externalOrgId ?? null,
      externalTeamId: channel.team.externalTeamId,
      uoaTeamRoles: viewer.actorContext?.actionContext.uoaTeamRoles,
      localTeamRole: viewerTeamRoleByTeamId.get(channel.teamId),
    })

  const principalNames = new Map<string, string | null>()
  for (const person of principalPeople) principalNames.set(person.userId, person.displayName)
  const groupAgentNames = new Map(groupAgents.map((agent) => [agent.id, agent.name]))
  const teamNames = new Map(
    (organization?.externalOrgId ? hierarchy?.entries : undefined)
      ?.filter((entry) => entry.organizationId === organization?.externalOrgId)
      .map((entry) => [entry.teamId, entry.label]) ?? [],
  )

  return channels.map((channel) => {
    const personalAssistantPresences: PersonalAssistantPresenceParticipant[] =
      (channel.agentBindings ?? []).flatMap((binding) => {
        const principalUserId = binding.principalUserId
        if (!principalUserId) return []
        const ownerName = principalNames.get(principalUserId)
        // The FK to channel_members makes this unreachable in production, but
        // fail closed rather than producing a malformed identity projection.
        if (!ownerName) return []
        const mentionName = `${ownerName} – PA`
        return [{
          agentId: parseAgentId(binding.agentId),
          avatarAttachmentId: binding.agent.avatarAttachmentId ?? undefined,
          displayName: principalUserId === userId ? 'Personal Assistant' : mentionName,
          id: binding.id,
          isPersonalAssistant: true as const,
          mentionName,
          principalUserId: parseUserId(principalUserId),
        }]
      })

    const dmUserId = dmUserIdByChannelId.get(channel.id) ?? null
    const dmLabel = dmUserId ? principalNames.get(dmUserId)?.trim() : null
    const groupParticipants = !dmLabel && shouldHydrateGroupDmLabel(channel, organization?.externalOrgId)
      ? groupParticipantsByChannelId.get(channel.id)
      : null
    const groupDmLabel = groupParticipants
      ? formatGroupDmLabel({
        agentIds: groupParticipants.agentIds,
        agentNames: groupAgentNames,
        otherUserIds: groupParticipants.otherUserIds,
        personNames: principalNames,
      })
      : null

    return {
    id: parseChannelId(channel.id),
    label: dmLabel || groupDmLabel || channel.label,
    slug: channel.slug,
    type: channel.type,
    systemChannelType: channel.systemChannelType ?? undefined,
    dmUserId,
    isGroupDm: isGroupDm(channel),
    visibility: channel.visibility,
    adminOnlyPosting: channel.adminOnlyPosting,
    mandatoryAnnouncements: channel.mandatoryAnnouncements,
    organizationId: parseOrganizationId(channel.organizationId),
    scope: channel.project?.channelRoot ? 'standalone' : 'project',
    projectId: channel.project ? parseProjectId(channel.project.id) : null,
    projectName: roomProjectName(channel, channel.project),
    teamId: parseTeamId(channel.teamId),
    teamName: organization?.externalOrgId ? teamNames.get(channel.team.externalTeamId ?? '') ?? null : channel.team.name,
    defaultThreadId: parseThreadId(defaultThreadIdByChannel.get(channel.id)!),
    // Every thread of the room, not only General: the badge is the room's.
    unreadCount: roomThreadsOf(channel).reduce(
      (total, thread) => total + (unreadCountsByThread.get(thread.id) ?? 0),
      0,
    ),
    lastMessageAt: lastMessageAtOf(channel),
    topic: channel.topic ?? null,
    description: channel.description ?? null,
    decisionPolicy: ChannelDecisionPolicySchema.nullable().parse(channel.decisionPolicy ?? null),
    archivedAt: channel.archivedAt?.toISOString() ?? null,
    memberRole: channel.members[0]?.role ?? null,
    muted: channel.members[0]?.muted ?? false,
    startWithLatestConversation: channel.members[0]?.startWithLatestConversation ?? false,
    viewerIsMember: channel.members[0] !== undefined,
    viewerCanManage: !channel.project?.archivedAt && viewerMayModify(channel),
    viewerCanConfigureAnnouncements: !channel.project?.archivedAt && viewerMayConfigureAnnouncements(channel),
    viewerCanPost: !channel.project?.archivedAt && channel.members[0] !== undefined
      && (!channel.adminOnlyPosting || viewerMayConfigureAnnouncements(channel)),
    // The binding routes' pre-policy gate, in their order: a standard
    // non-system channel, and an organisation owner or admin. Membership is
    // deliberately absent — management is not participation, so an admin
    // places an agent without joining, and a member who is not an admin may
    // not place one at all. This must stay the same answer
    // `canManageChannelAgents` gives in `mapChannelRecord`: two producers of
    // one field that disagree draw a control the route then refuses.
    viewerCanManageAgents:
      !channel.project?.archivedAt && channel.type === 'standard'
      && !channel.systemChannelType
      && viewerIsOrgAdmin,
    personalAssistantPresences,
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
    }
  })
}

export const joinPublicChannel = async (
  prisma: PrismaClient,
  input: {
    userId: string
    organizationId: string
    /** The selected team: another team's public channel is not joinable from here. */
    teamId: string
    channelId: string
    actorContext?: AuthorizedActionContext
    isOrganizationAdmin?: boolean
  },
): Promise<ChannelRecord | null> => {
  if (!await isCurrentTeamParticipant(prisma, input)) return null
  const added = await prisma.$transaction(async tx => {
    if (!await lockParticipationChannel(tx, input, 'public')) return false
    await tx.channelMember.upsert({
      where: { channelId_userId: { channelId: input.channelId, userId: input.userId } },
      create: { channelId: input.channelId, userId: input.userId },
      update: {},
    })
    return true
  })
  if (!added) return null

  const joined = await prisma.channel.findUniqueOrThrow({
    where: { id: input.channelId },
    include: channelTeamInclude,
  })
  return mapChannelRecord(prisma, joined, input.userId, {
    actorContext: input.actorContext,
    isOrganizationAdmin: input.isOrganizationAdmin,
  })
}
