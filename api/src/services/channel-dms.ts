import { Prisma, type PrismaClient } from '@prisma/client'
import { channelRoomTeamId } from '@nessie/db'
import { groupDmKey, legacySelfDmKey, personDmKey, type UoaSessionIdentity } from '@nessie/schemas'
import type { ChannelRecord } from '../contracts/team.js'
import {
  channelTeamInclude,
  ensureSharedAgentDm,
  listLiveTeamPeopleWithNames,
  loadTeamProjectScope,
  mapChannelRecord,
} from '@nessie/team-admin'

const uniqueParticipantIds = (currentUserId: string, targetUserId: string): string[] =>
  Array.from(new Set([currentUserId, targetUserId]))

const uniqueIds = (ids: string[]): string[] => Array.from(new Set(ids))

const isUniqueConstraintError = (error: unknown): error is Prisma.PrismaClientKnownRequestError =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

const loadSelectedTeamPeople = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; uoaIdentity?: UoaSessionIdentity },
) => listLiveTeamPeopleWithNames(prisma, input)


export const findOrCreateDmChannel = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string
    currentUserId: string
    targetUserId: string
    uoaIdentity?: UoaSessionIdentity
  },
): Promise<ChannelRecord | null> => {
  const teamProject = await loadTeamProjectScope(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
  })
  if (!teamProject) {
    return null
  }

  const participantUserIds = uniqueParticipantIds(input.currentUserId, input.targetUserId)
  const people = await loadSelectedTeamPeople(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.currentUserId,
    uoaIdentity: input.uoaIdentity,
  })
  if (participantUserIds.some((id) => !people.some((person) => person.userId === id))) {
    return null
  }

  const dmKey = personDmKey({
    organizationId: input.organizationId,
    teamId: input.teamId,
    userIds: [input.currentUserId, input.targetUserId],
  })
  const legacySelfKey = input.currentUserId === input.targetUserId
    ? legacySelfDmKey({ organizationId: input.organizationId, teamId: input.teamId, userId: input.currentUserId })
    : null

  const label = 'Direct Message'

  if (legacySelfKey && legacySelfKey !== dmKey) {
    const legacyChannel = await prisma.channel.findUnique({
      where: { dmKey: legacySelfKey },
      include: channelTeamInclude,
    })
    if (legacyChannel) {
      try {
        const migratedChannel = await prisma.channel.update({
          where: { id: legacyChannel.id },
          data: {
            dmKey,
            projectId: teamProject.projectId,
          },
          include: channelTeamInclude,
        })
        return mapChannelRecord(prisma, migratedChannel, input.currentUserId)
      } catch (error) {
        if (!isUniqueConstraintError(error)) {
          throw error
        }
      }
    }
  }

  try {
    const channel = await prisma.channel.upsert({
      where: { dmKey },
      create: {
        defaultTitleKind: 'direct_message',
        label,
        type: 'dm',
        organizationId: input.organizationId,
        projectId: teamProject.projectId,
        teamId: input.teamId,
        visibility: 'private',
        dmKey,
        members: {
          create: participantUserIds.map((userId) => ({ userId })),
        },
      },
      update: {},
      include: channelTeamInclude,
    })
    return mapChannelRecord(prisma, channel, input.currentUserId)
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const existing = await prisma.channel.findUniqueOrThrow({
        where: { dmKey },
        include: channelTeamInclude,
      })
      return mapChannelRecord(prisma, existing, input.currentUserId)
    }
    throw error
  }
}

export const createGroupFromDm = async (
  prisma: PrismaClient,
  input: {
    dmChannelId: string
    newUserId: string
    currentUserId: string
    uoaIdentity?: UoaSessionIdentity
  },
): Promise<ChannelRecord | null> => {
  const dmChannel = await prisma.channel.findUniqueOrThrow({
    where: { id: input.dmChannelId },
    include: {
      project: { select: { teamId: true } },
      agentBindings: {
        select: { agentId: true },
      },
    },
  })

  const people = await loadSelectedTeamPeople(prisma, {
    organizationId: dmChannel.organizationId,
    teamId: channelRoomTeamId(dmChannel),
    userId: input.currentUserId,
    uoaIdentity: input.uoaIdentity,
  })
  if (!people.some((person) => person.userId === input.currentUserId)
    || !people.some((person) => person.userId === input.newUserId)) {
    return null
  }

  const existingMembers = await prisma.channelMember.findMany({
    where: { channelId: input.dmChannelId },
    select: { userId: true },
  })
  const allUserIds = [
    ...new Set([
      ...existingMembers.map((member) => member.userId),
      input.newUserId,
    ]),
  ]

  if (allUserIds.some((id) => !people.some((person) => person.userId === id))) return null
  const label = 'Group conversation'
  const agentIds = dmChannel.agentBindings.map((binding) => binding.agentId)
  const dmKey = groupDmKey({
    agentIds,
    organizationId: dmChannel.organizationId,
    teamId: dmChannel.teamId,
    userIds: allUserIds,
  })

  try {
    const channel = await prisma.channel.upsert({
      where: { dmKey },
      create: {
        defaultTitleKind: 'group_conversation',
        label,
        type: 'dm',
        organizationId: dmChannel.organizationId,
        projectId: dmChannel.projectId,
        teamId: dmChannel.teamId,
        visibility: 'private',
        dmKey,
        members: {
          create: allUserIds.map((userId) => ({
            userId,
            role: userId === input.currentUserId ? 'owner' : 'member',
          })),
        },
        ...(agentIds.length > 0
          ? {
              agentBindings: {
                create: agentIds.map((agentId) => ({ agentId })),
              },
            }
          : {}),
      },
      update: {},
      include: channelTeamInclude,
    })
    return mapChannelRecord(prisma, channel, input.currentUserId)
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const existing = await prisma.channel.findUniqueOrThrow({
        where: { dmKey },
        include: channelTeamInclude,
      })
      return mapChannelRecord(prisma, existing, input.currentUserId)
    }
    throw error
  }
}

export const findOrCreateAgentDmChannel = async (
  prisma: PrismaClient,
  input: {
    agentId: string
    currentUserId: string
    organizationId: string
    teamId: string
    uoaIdentity?: UoaSessionIdentity
  },
): Promise<ChannelRecord | null> => {
  const teamProject = await loadTeamProjectScope(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
  })
  if (!teamProject) {
    return null
  }

  const [people, agent] = await Promise.all([
    loadSelectedTeamPeople(prisma, {
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.currentUserId,
      uoaIdentity: input.uoaIdentity,
    }),
    // Team-visible only. A private agent's one conversation is its owner's
    // home DM (`resolvePrivateAgentConversation`), and the database refuses to
    // bind it into this one — after the channel below had already committed.
    prisma.agent.findFirst({
      where: {
        agentKind: 'shared',
        id: input.agentId,
        organizationId: input.organizationId,
        surfacePolicy: 'shared',
        systemManaged: false,
        visibility: 'team',
      },
      select: { id: true, name: true },
    }),
  ])
  if (!people.some((person) => person.userId === input.currentUserId) || !agent) {
    return null
  }

  // The channel itself is `ensureSharedAgentDm` in @nessie/team-admin: the
  // worker reaches the same DM to wake a board watcher, and two spellings of
  // one key is how the two would drift apart.
  const channelId = await ensureSharedAgentDm(prisma, {
    agentId: agent.id,
    agentName: agent.name,
    organizationId: input.organizationId,
    projectId: teamProject.projectId,
    teamId: input.teamId,
    userId: input.currentUserId,
  })
  const channel = await prisma.channel.findUniqueOrThrow({
    where: { id: channelId },
    include: channelTeamInclude,
  })
  return mapChannelRecord(prisma, channel, input.currentUserId)
}

export const findOrCreatePrivateConversationChannel = async (
  prisma: PrismaClient,
  input: {
    agentIds: string[]
    currentUserId: string
    organizationId: string
    teamId: string
    userIds: string[]
    uoaIdentity?: UoaSessionIdentity
  },
): Promise<ChannelRecord | null> => {
  const selectedUserIds = uniqueIds(input.userIds)
  const selectedOtherUserIds = selectedUserIds.filter(
    (userId) => userId !== input.currentUserId,
  )
  const selectedAgentIds = uniqueIds(input.agentIds)

  if (selectedOtherUserIds.length === 0 && selectedAgentIds.length === 0) {
    return findOrCreateDmChannel(prisma, {
      currentUserId: input.currentUserId,
      organizationId: input.organizationId,
      targetUserId: input.currentUserId,
      teamId: input.teamId,
      uoaIdentity: input.uoaIdentity,
    })
  }

  if (selectedOtherUserIds.length === 1 && selectedAgentIds.length === 0) {
    return findOrCreateDmChannel(prisma, {
      currentUserId: input.currentUserId,
      organizationId: input.organizationId,
      targetUserId: selectedOtherUserIds[0]!,
      teamId: input.teamId,
      uoaIdentity: input.uoaIdentity,
    })
  }

  if (selectedOtherUserIds.length === 0 && selectedAgentIds.length === 1) {
    return findOrCreateAgentDmChannel(prisma, {
      agentId: selectedAgentIds[0]!,
      currentUserId: input.currentUserId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      uoaIdentity: input.uoaIdentity,
    })
  }

  const teamProject = await loadTeamProjectScope(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
  })
  if (!teamProject) {
    return null
  }

  const memberUserIds = uniqueIds([input.currentUserId, ...selectedUserIds])
  const [people, agents] = await Promise.all([
    loadSelectedTeamPeople(prisma, {
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.currentUserId,
      uoaIdentity: input.uoaIdentity,
    }),
    // Team-visible only, as for a one-agent DM: a private agent never joins a
    // group, so naming one is an unavailable recipient, not a database error.
    prisma.agent.findMany({
      where: {
        agentKind: 'shared',
        id: { in: selectedAgentIds },
        organizationId: input.organizationId,
        surfacePolicy: 'shared',
        systemManaged: false,
        visibility: 'team',
      },
      select: { id: true, name: true },
    }),
  ])
  if (memberUserIds.some((id) => !people.some((person) => person.userId === id))
    || agents.length !== selectedAgentIds.length) {
    return null
  }

  // Participant identities are live profile data, not a durable channel label.
  // The generic initial label can later be replaced with a user-authored title.
  const label = 'Group conversation'
  const dmKey = groupDmKey({
    agentIds: selectedAgentIds,
    organizationId: input.organizationId,
    teamId: input.teamId,
    userIds: memberUserIds,
  })

  try {
    const channel = await prisma.channel.upsert({
      where: { dmKey },
      create: {
        defaultTitleKind: 'group_conversation',
        label,
        type: 'dm',
        organizationId: input.organizationId,
        projectId: teamProject.projectId,
        teamId: input.teamId,
        visibility: 'private',
        dmKey,
        members: {
          create: memberUserIds.map((userId) => ({
            userId,
            role: userId === input.currentUserId ? 'owner' : 'member',
          })),
        },
        ...(selectedAgentIds.length > 0
          ? {
              agentBindings: {
                create: selectedAgentIds.map((agentId) => ({ agentId })),
              },
            }
          : {}),
      },
      update: {},
      include: channelTeamInclude,
    })
    return mapChannelRecord(prisma, channel, input.currentUserId)
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const existing = await prisma.channel.findUniqueOrThrow({
        where: { dmKey },
        include: channelTeamInclude,
      })
      return mapChannelRecord(prisma, existing, input.currentUserId)
    }
    throw error
  }
}
