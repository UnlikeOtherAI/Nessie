import type { PrismaClient } from '@prisma/client'
import { isOpenMentionChannel, mergeMentionCandidates, resolveMessageMentions } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { channelRoomTeamId } from '@nessie/db'
import { listLiveTeamPeopleWithNames } from '@nessie/team-admin'
import type { MessageMentions } from '@nessie/runtime'

type MessageMentionChannel = {
  members: Array<{ user: { id: string } }>
  organizationId: string
  systemChannelType: string | null
  teamId: string
  type: string
  visibility: string
  project: { teamId: string | null } | null
}

/** Resolve human mention IDs only against the destination's current team roster. */
export const resolveHumanMessageMentions = async (
  prisma: PrismaClient,
  input: {
    actorUserId: string
    channel: MessageMentionChannel
    content: string
    uoaIdentity?: UoaSessionIdentity
  },
): Promise<MessageMentions> => {
  if (!input.content.includes('@')) return { userIds: [], agentIds: [], broadcast: null }
  const liveTeamPeople = await listLiveTeamPeopleWithNames(prisma, {
    organizationId: input.channel.organizationId,
    teamId: channelRoomTeamId(input.channel),
    userId: input.actorUserId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
  })
  const livePeopleById = new Map(liveTeamPeople.map((person) => [person.userId, person]))
  const channelMentionCandidates = input.channel.members.flatMap((member) => {
    const livePerson = livePeopleById.get(member.user.id)
    return livePerson ? [livePerson] : []
  })
  const openMentionCandidates = isOpenMentionChannel(input.channel) ? liveTeamPeople : []
  return resolveMessageMentions(input.content, {
    members: mergeMentionCandidates(channelMentionCandidates, openMentionCandidates),
  })
}
