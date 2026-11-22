import type { Prisma, PrismaClient } from '@prisma/client'
import { commsEndpointAudienceWhere } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { isLiveCommsTeamMember, SmsE164, UoaRosterUnavailableError } from '@nessie/team-admin'
import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import { listSelectedTeamPeople } from '../selected-team-people.js'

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
  prisma: Prisma.TransactionClient,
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

/** An endpoint requires both live membership and its own audience admission. */
export const visibleCommsEndpointWhere = async (
  prisma: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
): Promise<Prisma.CommsEndpointWhereInput> => ({
  organizationId: actor.tenant.organizationId,
  teamId: { in: await visibleCommsTeamIds(prisma, actor) },
  ...commsEndpointAudienceWhere(actor.actor.actorId),
})

export const visibleCommsEndpoints = async (
  prisma: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
): Promise<Array<{ id: string; teamId: string }>> =>
  prisma.commsEndpoint.findMany({
    where: await visibleCommsEndpointWhere(prisma, actor),
    select: { id: true, teamId: true },
    orderBy: { id: 'asc' },
  })

export const visibleCommsEndpointIds = async (
  prisma: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
): Promise<string[]> => {
  const endpoints = await visibleCommsEndpoints(prisma, actor)
  return endpoints.map((endpoint) => endpoint.id)
}

/** The live selected-team roster supplies identity and membership together. */
export const eligibleCommsAssignees = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
  directory?: UoaIdentityDirectory,
): Promise<Array<{ id: string; displayName: string | null }>> => {
  const ids = [...new Set(teamIds)]
  if (actor.actor.actorType !== 'user' || ids.length !== 1 || ids[0] !== actor.tenant.teamId) return []
  if (!directory) {
    const organization = await prisma.organization.findUnique({ where: { id: actor.tenant.organizationId },
      select: { externalOrgId: true } })
    if (!organization) return []
    if (organization.externalOrgId) throw new UoaRosterUnavailableError('Current team directory is unavailable.')
    const members = await prisma.teamMember.findMany({ where: { teamId: ids[0], user: {
      uoaSub: null, organizationMembers: { some: { organizationId: actor.tenant.organizationId, deactivatedAt: null } },
    } }, select: { user: { select: { id: true, displayName: true } } } })
    return members.map(member => member.user)
  }
  const people = await listSelectedTeamPeople(prisma, { organizationId: actor.tenant.organizationId,
    teamId: ids[0]!, identity: actor.actionContext.uoaIdentity }, directory)
  return people.filter(person => !person.deactivatedAt)
    .map(person => ({ id: person.id, displayName: person.displayName }))
}

/** Assignment also requires a response grant on every source stream. */
export const eligibleCommsResponders = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
  endpointIds: string[],
  directory?: UoaIdentityDirectory,
): Promise<Array<{ id: string; displayName: string | null }>> => {
  const users = await eligibleCommsAssignees(prisma, actor, teamIds, directory)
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
  prisma: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  conversationId: string,
) => {
  const visible = await visibleCommsEndpointWhere(prisma, actor)
  const conversation = await prisma.commsConversation.findFirst({
    where: {
      id: conversationId,
      organizationId: actor.tenant.organizationId,
      streams: { some: {}, every: { stream: { endpoint: visible } } },
    },
    include: {
      streams: { include: { stream: { include: { endpoint: {
        include: {
          mailboxConnection: { select: { status: true, teamId: true, organizationId: true } },
          metaPageConnection: { select: { status: true } },
          smsAllocations: { where: { endedAt: null }, select: { number: {
            select: { status: true, routingReady: true, registrationReady: true },
          } } },
          grants: { where: { userId: actor.actor.actorId } },
        },
      } } } } },
    },
  })
  if (!conversation) return null
  const roles = conversation.streams.map((link) =>
    link.stream.endpoint.grants[0]?.role ?? null)
  const canHandle = roles.every((role) => role === 'responder' || role === 'manager')
  const canManage = roles.every((role) => role === 'manager')
  // The same grant and assignee conditions for every provider; what differs is
  // the store that holds the sender's credential.
  const canReply = canHandle && conversation.assignedUserId === actor.actor.actorId
    && conversation.streams.some(({ stream: { endpoint, customerAddress } }) => endpoint.status === 'active'
      && (endpoint.provider === 'email'
        ? endpoint.mailboxConnection?.status === 'active'
        : endpoint.provider === 'sms'
          ? SmsE164.safeParse(customerAddress).success && endpoint.smsAllocations[0]?.number.status === 'active'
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
