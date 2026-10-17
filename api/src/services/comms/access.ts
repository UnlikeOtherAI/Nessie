import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  isLiveCommsTeamMember,
  listLiveTeamPeopleWithNames,
  type UoaRosterDeps,
} from '@nessie/team-admin'

const isHuman = (actor: AuthorizedActionContext): boolean => actor.actor.actorType === 'user'

/**
 * The team this request reads Clients inside: its selected team
 * (`tenant.teamId`), and only while the person is a live member of it. A
 * person in two teams reads one team's customers, endpoints, contacts and CRM
 * at a time; another team is reached by switching, never as the union of
 * every membership (docs/standards/team-model.md). A list, so callers that
 * name a team check it against this one.
 */
export const visibleCommsTeamIds = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<string[]> => {
  if (!isHuman(actor)) return []
  const teamId = actor.tenant.teamId
  if (!teamId) return []
  // Admission fetched the UOA roles for this request. Stable bindings plus
  // these live roles are the authority; project anchors and durable local
  // membership copies cannot admit a bound team or synthetic org-wide team.
  const member = await isLiveCommsTeamMember(prisma, {
    organizationId: actor.tenant.organizationId,
    teamId,
    userId: actor.actor.actorId,
    uoaTeamRoles: actor.actionContext.uoaTeamRoles,
  })
  return member ? [teamId] : []
}

/** The Clients accounts a set of already-entitled teams owns. */
export const commsEndpointsForTeams = async (
  prisma: PrismaClient,
  organizationId: string,
  teamIds: string[],
): Promise<Array<{ id: string; teamId: string }>> => {
  if (teamIds.length === 0) return []
  return prisma.commsEndpoint.findMany({
    where: { organizationId, teamId: { in: teamIds } },
    select: { id: true, teamId: true },
    orderBy: { id: 'asc' },
  })
}

export const visibleCommsEndpointIds = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<string[]> => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  const endpoints = await commsEndpointsForTeams(prisma, actor.tenant.organizationId, teamIds)
  return endpoints.map((endpoint) => endpoint.id)
}

/** Resolve candidates from each owning team's live or genuinely local roster. */
export const eligibleCommsAssignees = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
  rosterDeps: UoaRosterDeps = {},
): Promise<Array<{ id: string; displayName: string | null }>> => {
  const uniqueTeamIds = [...new Set(teamIds)]
  if (uniqueTeamIds.length === 0) return []
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const uoaIdentity = actor.actionContext.uoaIdentity
  const peopleByTeam = await Promise.all(uniqueTeamIds.map(async (teamId) => {
    const people = await listLiveTeamPeopleWithNames(prisma, {
      organizationId,
      teamId,
      userId,
      ...(uoaIdentity ? { uoaIdentity } : {}),
    }, rosterDeps)
    return new Map(people.map((person) => [person.userId, person]))
  }))
  const candidates = [...(peopleByTeam[0]?.keys() ?? [])]
    .filter((id) => peopleByTeam.every((people) => people.has(id)))
  return candidates.map((id) => ({
    id,
    displayName: peopleByTeam[0]?.get(id)?.displayName ?? null,
  })).sort((left, right) => (left.displayName ?? '').localeCompare(right.displayName ?? ''))
}

/** Assignment also requires a response grant on every source stream. */
export const eligibleCommsResponders = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
  endpointIds: string[],
  rosterDeps: UoaRosterDeps = {},
): Promise<Array<{ id: string; displayName: string | null }>> => {
  const users = await eligibleCommsAssignees(prisma, actor, teamIds, rosterDeps)
  const uniqueEndpointIds = [...new Set(endpointIds)]
  if (uniqueEndpointIds.length === 0 || users.length === 0) return []
  const grants = await prisma.commsEndpointGrant.groupBy({
    by: ['userId'],
    where: {
      endpointId: { in: uniqueEndpointIds },
      userId: { in: users.map((user) => user.id) },
    },
    _count: { endpointId: true },
  })
  const granted = new Set(grants.filter((grant) =>
    grant._count.endpointId === uniqueEndpointIds.length).map((grant) => grant.userId))
  return users.filter((user) => granted.has(user.id))
}

export const loadCommsConversationAccess = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
) => {
  const visibleEndpointIds = new Set(await visibleCommsEndpointIds(prisma, actor))
  const conversation = await prisma.commsConversation.findFirst({
    where: { id: conversationId, organizationId: actor.tenant.organizationId },
    include: {
      streams: { include: { stream: { include: { endpoint: {
        include: {
          mailboxConnection: { select: { status: true } },
          metaPageConnection: { select: { status: true } },
          smsAllocations: { where: { endedAt: null }, select: { number: {
            select: { status: true, routingReady: true, registrationReady: true },
          } } },
          grants: { where: { userId: actor.actor.actorId } },
        },
      } } } } },
    },
  })
  if (!conversation || conversation.streams.length === 0) return null
  if (conversation.streams.some((link) => !visibleEndpointIds.has(link.stream.endpointId))) {
    return null
  }
  const roles = conversation.streams.map((link) =>
    link.stream.endpoint.grants[0]?.role ?? null)
  const canHandle = roles.every((role) => role === 'responder' || role === 'manager')
  const canManage = roles.every((role) => role === 'manager')
  // The same grant and assignee conditions for every provider; what differs is
  // the store that holds the sender's credential.
  const canReply = canHandle && conversation.assignedUserId === actor.actor.actorId
    && conversation.streams.some(({ stream: { endpoint } }) => endpoint.status === 'active'
      && (endpoint.provider === 'email'
        ? endpoint.mailboxConnection?.status === 'active'
        : endpoint.provider === 'sms'
          ? endpoint.smsAllocations[0]?.number.status === 'active'
            && endpoint.smsAllocations[0].number.routingReady && endpoint.smsAllocations[0].number.registrationReady
          : endpoint.provider === 'web'
            // A website chat has no provider credential: an active one sends.
            || ((endpoint.provider === 'facebook' || endpoint.provider === 'instagram')
              && endpoint.metaPageConnection?.status === 'active')))
  const permissions = {
    canRead: true,
    canNote: canHandle,
    canClaim: canHandle,
    canAssign: canManage,
    canUpdateState: canHandle,
    canReply,
    canManage,
  }
  return { conversation, permissions }
}
