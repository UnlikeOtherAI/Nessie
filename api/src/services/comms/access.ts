import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, TeamMemberRecord } from '@nessie/schemas'
import { listTeamMembers, withUoaRosterSubjectAssertion } from '@nessie/team-admin'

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
  const organizationId = actor.tenant.organizationId
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { externalOrgId: true },
  })
  if (!org) return []
  if (org.externalOrgId) {
    // Admission fetched these from UOA for this request. A missing live result
    // cannot fall back to durable TeamMember copies of a UOA team. An
    // organisation-wide team is Nessie's own: its members are the
    // `TeamMember` rows every organisation member is projected into
    // (docs/standards/team-model.md), so those rows admit there.
    const externalTeamIds = Object.keys(actor.actionContext.uoaTeamRoles ?? {})
    const team = await prisma.team.findFirst({
      where: {
        id: teamId,
        project: { organizationId },
        OR: [
          ...(externalTeamIds.length > 0
            ? [{ externalOrgId: org.externalOrgId, externalTeamId: { in: externalTeamIds } }]
            : []),
          { organizationWide: true, members: { some: { userId: actor.actor.actorId } } },
        ],
      },
      select: { id: true },
    })
    return team ? [team.id] : []
  }
  const membership = await prisma.teamMember.findFirst({
    where: {
      teamId,
      userId: actor.actor.actorId,
      team: { project: { organizationId } },
    },
    select: { teamId: true },
  })
  return membership ? [membership.teamId] : []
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

/**
 * Every active member of one bound team, read live from UOA as the caller.
 * Nothing here is persisted: names and subjects stay UOA's.
 */
export const listActiveUoaTeamMembers = async (
  target: { externalOrgId: string; externalTeamId: string },
  actor: AuthorizedActionContext,
): Promise<TeamMemberRecord[]> => {
  const members: TeamMemberRecord[] = []
  let cursor: string | undefined
  for (let pageNumber = 0; pageNumber < 20; pageNumber += 1) {
    const page = await listTeamMembers(target, {
      status: 'ACTIVE',
      limit: 100,
      ...(cursor ? { cursor } : {}),
    }, withUoaRosterSubjectAssertion(target, actor.actionContext.uoaIdentity))
    members.push(...page.items)
    if (!page.meta.hasMore) break
    if (!page.meta.nextCursor || pageNumber === 19) {
      throw new Error('COMMS_TEAM_ROSTER_INCOMPLETE')
    }
    cursor = page.meta.nextCursor
  }
  return members
}

/** Resolve assignable people from the live provider roster in bound tenants. */
export const eligibleCommsAssignees = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
): Promise<Array<{ id: string; displayName: string }>> => {
  const uniqueTeamIds = [...new Set(teamIds)]
  const organization = await prisma.organization.findUnique({
    where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true },
  })
  if (!organization) return []
  const teams = await prisma.team.findMany({
    where: { id: { in: uniqueTeamIds }, project: {
      organizationId: actor.tenant.organizationId,
    } },
    select: { id: true, externalOrgId: true, externalTeamId: true },
  })
  if (teams.length !== uniqueTeamIds.length) return []
  const teamMembers: Array<Set<string>> = []
  for (const team of teams) {
    if (organization.externalOrgId) {
      if (!team.externalOrgId || !team.externalTeamId
        || team.externalOrgId !== organization.externalOrgId) return []
      const subjects = new Set((await listActiveUoaTeamMembers({
        externalOrgId: team.externalOrgId,
        externalTeamId: team.externalTeamId,
      }, actor)).map((member) => member.uoaSub))

      const users = await prisma.user.findMany({
        where: { uoaSub: { in: [...subjects] } },
        select: { id: true },
      })
      teamMembers.push(new Set(users.map((user) => user.id)))
    } else {
      const members = await prisma.teamMember.findMany({
        where: { teamId: team.id },
        select: { userId: true },
      })
      teamMembers.push(new Set(members.map((member) => member.userId)))
    }
  }
  const candidates = [...(teamMembers[0] ?? [])].filter((id) =>
    teamMembers.every((members) => members.has(id)))
  return prisma.user.findMany({
    where: {
      id: { in: candidates },
      organizationMembers: {
        some: { organizationId: actor.tenant.organizationId, deactivatedAt: null },
      },
    },
    select: { id: true, displayName: true },
    orderBy: { displayName: 'asc' },
  })
}

/** Assignment also requires a response grant on every source stream. */
export const eligibleCommsResponders = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
  endpointIds: string[],
): Promise<Array<{ id: string; displayName: string }>> => {
  const users = await eligibleCommsAssignees(prisma, actor, teamIds)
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
          : (endpoint.provider === 'facebook' || endpoint.provider === 'instagram')
            && endpoint.metaPageConnection?.status === 'active'))
  const permissions = {
    canRead: true,
    canNote: canHandle,
    canClaim: canHandle,
    canAssign: canManage,
    canUpdateState: canHandle,
    canReply,
  }
  return { conversation, permissions }
}
