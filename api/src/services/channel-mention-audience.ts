import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, isSelectedTeam, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { actorHumanAssuranceResolver } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { canModifyChannel, listLiveTeamPeople } from '@nessie/team-admin'

/** Report live selected-team nonmembers even when a public channel is readable. */
export type ChannelMentionAudience = {
  unavailable?: true
  outsiderUserIds: string[]
  viewerCanAddMembers: boolean
}

export type ChannelMentionAudienceResult =
  | { kind: 'resolved'; audience: ChannelMentionAudience }
  | { kind: 'channel_not_found' }

export const resolveChannelMentionAudience = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { channelId: string; userIds: string[] },
  readPeople = listLiveTeamPeople,
): Promise<ChannelMentionAudienceResult> => {
  const organizationId = actorContext.tenant.organizationId
  const actorId = actorContext.actor.actorId
  const channel = await prisma.channel.findFirst({
    where: { id: input.channelId, organizationId, deletedAt: null,
      AND: [channelInTeamWhere(selectedTeamIdOf(actorContext.tenant), teamViewerOf(actorContext)), { OR: [
        { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
      ] }],
    },
    select: {
      systemChannelType: true,
      type: true,
      visibility: true,
      members: {
        where: { userId: { in: [actorId, ...input.userIds] } },
        select: { userId: true },
      },
    },
  })
  if (!channel) return { kind: 'channel_not_found' }
  const memberIds = new Set(channel.members.map((member) => member.userId))
  // Somebody who cannot read the channel learns nothing about it.
  if (!memberIds.has(actorId) && channel.visibility !== 'public') {
    return { kind: 'channel_not_found' }
  }

  const none = { kind: 'resolved' as const, audience: { outsiderUserIds: [], viewerCanAddMembers: false } }
  if (
    channel.type === 'dm'
    || channel.systemChannelType
  ) {
    return none
  }

  const candidateIds = input.userIds.filter(userId => userId !== actorId)
  if (candidateIds.length === 0) return none
  const teamId = selectedTeamIdOf(actorContext.tenant)
  const people = isSelectedTeam(teamId) ? await readPeople(prisma, { organizationId, teamId,
    uoaIdentity: actorContext.actionContext.uoaIdentity,
  }, { assuranceResolver: actorHumanAssuranceResolver(actorContext) }) : []
  const activeIds = new Set(people.map(row => row.userId))
  // A stale picker cannot silently treat an unavailable identity as a channel
  // member. The boolean makes no claim about where the missing person belongs.
  const unavailable = candidateIds.some(id => !activeIds.has(id))
  const outsiderUserIds = candidateIds.filter(id => activeIds.has(id) && !memberIds.has(id))
  if (!outsiderUserIds.length) return { kind: 'resolved', audience: {
    ...none.audience, ...(unavailable ? { unavailable: true } : {}),
  } }

  const manage = await canModifyChannel(prisma, {
    channelId: input.channelId,
    isOrganizationAdmin: isAdminActor(actorContext),
    organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    userId: actorId,
  })
  return {
    kind: 'resolved',
    audience: { outsiderUserIds, viewerCanAddMembers: manage !== null, ...(unavailable ? { unavailable: true } : {}) },
  }
}
