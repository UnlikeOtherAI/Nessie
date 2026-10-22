import type { PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { isOpenMentionChannel, listOpenChannelMentionCandidates, mergeMentionCandidates,
  type MentionCandidate, type UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { listLiveTeamPeople, type LivePersonDisplayResolver } from '@nessie/team-admin'
import { createWorkerPersonReader } from './person-displays.js'

type Deps = {
  prisma: PrismaClient
  personDisplays?: LivePersonDisplayResolver
  uoaAssuranceResolver?: UoaAssuranceResolver
}

/** Resolve only current selected-team people; room membership narrows private destinations. */
export const readWorkerMentionPeople = async (
  deps: Deps,
  input: { organizationId: string; channelId: string; actorContext?: AuthorizedActionContext },
  readers = { listTeamPeople: listLiveTeamPeople, createPersonReader: createWorkerPersonReader },
): Promise<MentionCandidate[]> => {
  const channel = await deps.prisma.channel.findFirst({ where: {
    id: input.channelId, organizationId: input.organizationId,
  }, select: { organizationId: true, organization: { select: { externalOrgId: true } },
    systemChannelType: true, type: true, visibility: true, members: { select: { userId: true } },
  } })
  if (!channel) return []
  const teamId = await resolveChannelOwningTeamId(deps.prisma, input)
  if (!teamId) return []
  const memberIds = new Set(channel.members.map(member => member.userId))
  if (channel.organization.externalOrgId) {
    // A machine job has no human directory authority. Explicit recipient ids
    // still follow their existing path and do not need a human display name.
    if (!input.actorContext || (!input.actorContext.actionContext.uoaIdentity
      && input.actorContext.actor.actorType !== 'user'
      && !input.actorContext.actionContext.effectiveUserId)) return []
    const people = await readers.listTeamPeople(deps.prisma, {
      organizationId: input.organizationId, teamId,
      uoaIdentity: input.actorContext.actionContext.uoaIdentity,
    }, { assuranceResolver: deps.uoaAssuranceResolver })
    const eligible = people.filter(person => isOpenMentionChannel(channel) || memberIds.has(person.userId))
    const names = await readers.createPersonReader(deps.prisma, {
      actorContext: input.actorContext, organizationId: input.organizationId, teamId,
    }, deps.personDisplays)(eligible.map(person => person.userId))
    return eligible.map(person => ({ userId: person.userId, displayName: names.get(person.userId) ?? null }))
  }
  const users = await deps.prisma.user.findMany({ where: { id: { in: [...memberIds] }, uoaSub: null,
    organizationMembers: { some: { organizationId: input.organizationId, deactivatedAt: null } },
    teamMembers: { some: { teamId } },
  }, select: { id: true, displayName: true } })
  return mergeMentionCandidates(users.map(user => ({ userId: user.id, displayName: user.displayName })),
    await listOpenChannelMentionCandidates(deps.prisma, { ...channel, teamId, organizationId: input.organizationId }))
}
