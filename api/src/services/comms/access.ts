import type { PrismaClient } from '@prisma/client'
import { freshTeamAuthority, readCurrentTeamDirectory } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import type { AuthorizedActionContext, TeamMemberRecord } from '@nessie/schemas'
import { listTeamMembers, withUoaRosterSubjectAssertion } from '@nessie/team-admin'

const isHuman = (actor: AuthorizedActionContext): boolean => actor.actor.actorType === 'user'

/** Clients content is reachable only through this genuine original Team admission. */
export const visibleCommsTeamIds = async (
  _prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<string[]> => {
  if (!isHuman(actor)) return []
  const current = await freshTeamAuthority()
  if (current.scope.principalKind !== 'user' || current.scope.principalId !== actor.actor.actorId
    || current.scope.organizationId !== actor.tenant.organizationId) throw new TeamScopeError()
  return [current.scope.teamId]
}

/** The Clients accounts a set of already-entitled teams owns. */
export const commsEndpointsForTeams = async (
  prisma: PrismaClient,
  organizationId: string,
  teamIds: string[],
): Promise<Array<{ id: string; teamId: string }>> => {
  const current = await freshTeamAuthority()
  if (current.scope.organizationId !== organizationId) throw new TeamScopeError()
  if (teamIds.length === 0 || !teamIds.includes(current.scope.teamId)) return []
  const rows = await prisma.commsEndpoint.findMany({
    where: { organizationId, teamId: current.scope.teamId },
    select: { id: true, teamId: true },
    orderBy: { id: 'asc' },
  })
  await freshTeamAuthority()
  return rows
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
  const current = await freshTeamAuthority()
  if (!isHuman(actor) || current.scope.principalKind !== 'user'
    || current.scope.principalId !== actor.actor.actorId || current.scope.organizationId !== actor.tenant.organizationId
    || current.scope.externalOrganizationId !== target.externalOrgId
    || current.scope.externalTeamId !== target.externalTeamId || !current.uoaIdentity) throw new TeamScopeError()
  const members: TeamMemberRecord[] = []
  let cursor: string | undefined
  for (let pageNumber = 0; pageNumber < 20; pageNumber += 1) {
    const original = await freshTeamAuthority()
    if (!original.uoaIdentity) throw new TeamScopeError()
    const page = await listTeamMembers(target, {
      status: 'ACTIVE',
      limit: 100,
      ...(cursor ? { cursor } : {}),
    }, withUoaRosterSubjectAssertion(target, original.uoaIdentity))
    await freshTeamAuthority()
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
  _prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
): Promise<Array<{ id: string; displayName: string }>> => {
  const current = await freshTeamAuthority()
  if (current.scope.organizationId !== actor.tenant.organizationId || current.scope.principalKind !== 'user'
    || current.scope.principalId !== actor.actor.actorId) throw new TeamScopeError()
  const uniqueTeamIds = [...new Set(teamIds)]
  if (uniqueTeamIds.length !== 1 || uniqueTeamIds[0] !== current.scope.teamId) return []
  const members = await readCurrentTeamDirectory()
  await freshTeamAuthority()
  return members.map((member) => ({ id: member.userId, displayName: member.displayName }))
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
