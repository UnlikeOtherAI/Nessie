import type { Channel, PrismaClient } from '@prisma/client'
import { parseGroupDmKey, type UoaSessionIdentity } from '@nessie/schemas'
import { isGroupDm, resolveDmUserId, type LivePersonDisplayResolver } from '@nessie/team-admin'

export const GROUP_DM_PLACEHOLDER_LABEL = 'Private chat'

export type DmLabelChannel = Pick<Channel, 'dmKey' | 'id' | 'label' | 'systemChannelType' | 'type'> & {
  members?: readonly { userId: string }[]
}

export type GroupDmParticipants = {
  agentIds: string[]
  otherUserIds: string[]
}

export const shouldHydrateGroupDmLabel = (
  channel: Pick<DmLabelChannel, 'dmKey' | 'label' | 'systemChannelType' | 'type'>,
  externalOrgId?: string | null,
): boolean =>
  isGroupDm(channel) && (channel.label === GROUP_DM_PLACEHOLDER_LABEL || Boolean(externalOrgId))

export const groupDmParticipants = (
  channel: Pick<DmLabelChannel, 'dmKey' | 'members' | 'systemChannelType' | 'type'>,
  viewerUserId: string,
): GroupDmParticipants | null => {
  if (!isGroupDm(channel)) return null
  const parsed = parseGroupDmKey(channel.dmKey)
  const memberUserIds = channel.members?.map((member) => member.userId) ?? []
  const allUserIds = memberUserIds.length > 0 ? memberUserIds : (parsed?.userIds ?? [])
  return {
    agentIds: parsed?.agentIds ?? [],
    otherUserIds: [...new Set(allUserIds.filter((id) => id !== viewerUserId))],
  }
}

export const formatGroupDmLabel = (input: {
  agentIds?: readonly string[]
  agentNames?: ReadonlyMap<string, string | null>
  otherUserIds: readonly string[]
  personNames: ReadonlyMap<string, string | null>
}): string | null => {
  const humanNames = input.otherUserIds
    .map((id) => input.personNames.get(id)?.trim() ?? '')
    .filter(Boolean)
    .sort()
  const agentNames = (input.agentIds ?? [])
    .map((id) => input.agentNames?.get(id)?.trim() ?? '')
    .filter(Boolean)
    .sort()
  const parts = [...humanNames, ...agentNames]
  return parts.length > 0 ? parts.join(', ') : null
}

/**
 * Resolve live per-viewer display labels for 1:1 DMs and UOA/placeholder Group
 * DMs without ever persisting human PII back to `Channel.label`.
 */
export const resolveChannelDmDisplayLabels = async (
  prisma: PrismaClient,
  viewer: {
    identity?: UoaSessionIdentity
    organizationId: string
    personDisplays?: LivePersonDisplayResolver
    teamId: string
    userId: string
  },
  channels: readonly DmLabelChannel[],
  externalOrgId?: string | null,
): Promise<Map<string, string | null>> => {
  const dmUserIdByChannelId = new Map<string, string>()
  const groupParticipantsByChannelId = new Map<string, GroupDmParticipants>()
  const userIds: string[] = []
  const agentIds: string[] = []

  for (const channel of channels) {
    const dmUserId = resolveDmUserId(channel, viewer.userId)
    if (dmUserId) {
      dmUserIdByChannelId.set(channel.id, dmUserId)
      userIds.push(dmUserId)
      continue
    }
    if (!shouldHydrateGroupDmLabel(channel, externalOrgId)) continue
    const participants = groupDmParticipants(channel, viewer.userId)
    if (!participants) continue
    groupParticipantsByChannelId.set(channel.id, participants)
    userIds.push(...participants.otherUserIds)
    agentIds.push(...participants.agentIds)
  }

  const uniqueUserIds = [...new Set(userIds)]
  const uniqueAgentIds = [...new Set(agentIds)]
  const [people, agents] = await Promise.all([
    uniqueUserIds.length > 0 && viewer.personDisplays
      ? viewer.personDisplays.resolve(prisma, {
          identity: viewer.identity,
          organizationId: viewer.organizationId,
          teamId: viewer.teamId,
          userIds: uniqueUserIds,
        })
      : Promise.resolve([]),
    uniqueAgentIds.length > 0
      ? prisma.agent.findMany({
          where: { id: { in: uniqueAgentIds }, agentKind: { not: 'personal_assistant' } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ])

  const personNames = new Map(people.map((person) => [person.userId, person.displayName?.trim() || null]))
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]))
  const labels = new Map<string, string | null>()

  for (const [channelId, dmUserId] of dmUserIdByChannelId) {
    labels.set(channelId, personNames.get(dmUserId) ?? null)
  }
  for (const [channelId, participants] of groupParticipantsByChannelId) {
    labels.set(channelId, formatGroupDmLabel({
      agentIds: participants.agentIds,
      agentNames,
      otherUserIds: participants.otherUserIds,
      personNames,
    }))
  }
  return labels
}
