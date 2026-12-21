import type { Prisma, PrismaClient } from '@prisma/client'
import { commsEndpointAudienceWhere } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import {
  isLiveCommsTeamMember,
  isPrivateOutboxBinding,
  PRIVATE_OUTBOX_PREFIX,
  privateOutboxSource,
  sharedClientsEndpointWhere,
  sharedMailboxIsActive,
  SmsE164,
  UoaRosterUnavailableError,
} from '@nessie/team-admin'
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

/**
 * An endpoint requires both live membership and its own audience admission.
 * Paired agents can read team channels and shared private Outbox replies.
 * Other personal channels stay with their owner in Nessie.
 */
export const visibleCommsEndpointWhere = async (
  prisma: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  knownTeamIds?: readonly string[],
): Promise<Prisma.CommsEndpointWhereInput> => ({
  organizationId: actor.tenant.organizationId,
  teamId: { in: knownTeamIds ? [...knownTeamIds] : await visibleCommsTeamIds(prisma, actor) },
  AND: [
    commsEndpointAudienceWhere(actor.actor.actorId),
    sharedClientsEndpointWhere,
    ...(actor.actionContext.agentCredentialId
      ? [{ OR: [{ personalOwnerUserId: null }, { externalAccountId: { startsWith: PRIVATE_OUTBOX_PREFIX } }] }]
      : []),
  ],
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
  const endpoints = await prisma.commsEndpoint.findMany({
    where: {
      id: { in: uniqueEndpointIds },
      organizationId: actor.tenant.organizationId,
      teamId: { in: teamIds },
    },
    select: { id: true, audience: true, externalAccountId: true },
  })
  if (
    endpoints.length !== uniqueEndpointIds.length
    || endpoints.some(e => e.audience === 'personal' && !isPrivateOutboxBinding(e.externalAccountId))
  ) return []
  const legacyIds = endpoints
    .filter(e => e.audience !== 'team' && !isPrivateOutboxBinding(e.externalAccountId))
    .map(e => e.id)
  if (!legacyIds.length) return users
  const grants = await prisma.commsEndpointGrant.groupBy({
    by: ['userId'],
    where: {
      endpointId: { in: legacyIds },
      userId: { in: users.map((user) => user.id) },
    },
    _count: { endpointId: true },
  })
  const granted = new Set(grants.filter((grant) =>
    grant._count.endpointId === legacyIds.length).map((grant) => grant.userId))
  return users.filter((user) => granted.has(user.id))
}

const conversationRead = (actor: AuthorizedActionContext, visible: Prisma.CommsEndpointWhereInput) => ({
  where: {
    organizationId: actor.tenant.organizationId,
    streams: { some: {}, every: { stream: { endpoint: visible } } },
  },
  include: {
    streams: { include: { stream: { include: { endpoint: {
      include: {
        mailboxConnection: { select: { status: true, teamId: true, organizationId: true } },
        gmailConnection: { select: { status: true, ownerUserId: true, teamId: true, providerAccountId: true } },
        whatsAppConnection: { select: { subscribedAt: true } },
        metaPageConnection: { select: { status: true } },
        smsAllocations: { where: { endedAt: null }, select: { number: {
          select: { status: true, routingReady: true, registrationReady: true },
        } } },
        grants: { where: { userId: actor.actor.actorId } },
      },
    } } } } },
  },
}) satisfies Prisma.CommsConversationFindManyArgs

type Conversation = Prisma.CommsConversationGetPayload<ReturnType<typeof conversationRead>>

export const loadCommsConversationAccess = async (
  prisma: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  conversationId: string,
) => {
  const { where, include } = conversationRead(actor, await visibleCommsEndpointWhere(prisma, actor))
  const row = await prisma.commsConversation.findFirst({ where: { ...where, id: conversationId }, include })
  return row ? projectConversationAccess(prisma, actor, row) : null
}

/** Recheck every source on the sender page together, after selecting the email window.
 * Missing rows stay missing in their original positions so a lost grant refuses the read.
 */
export const loadCommsConversationAccesses = async (
  prisma: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  ids: string[],
) => {
  if (!ids.length) return []
  const { where, include } = conversationRead(actor, await visibleCommsEndpointWhere(prisma, actor))
  const rows = await prisma.commsConversation.findMany({ where: { ...where, id: { in: ids } }, include })
  const byId = new Map(rows.map(row => [row.id, row]))
  const outbox = new Map<string, Promise<boolean>>()
  return Promise.all(ids.map(id => {
    const row = byId.get(id)
    return row ? projectConversationAccess(prisma, actor, row, outbox) : null
  }))
}

const projectConversationAccess = async (
  prisma: Prisma.TransactionClient, actor: AuthorizedActionContext, conversation: Conversation,
  outbox = new Map<string, Promise<boolean>>(),
) => {
  const endpoints = conversation.streams.map(link => link.stream.endpoint)
  const personal = endpoints.some(endpoint => endpoint.audience === 'personal' && !isPrivateOutboxBinding(endpoint.externalAccountId))
  const canHandle = endpoints.every(endpoint => endpoint.audience === 'team'
    || (endpoint.audience === 'personal'
      ? isPrivateOutboxBinding(endpoint.externalAccountId) || endpoint.personalOwnerUserId === actor.actor.actorId
      : endpoint.grants.some(grant => grant.role === 'manager' || grant.role === 'responder')))
  const canManage = endpoints.every(endpoint => endpoint.grants.some(grant => grant.role === 'manager')
    || ((endpoint.audience === 'team' || isPrivateOutboxBinding(endpoint.externalAccountId)) && isAdminActor(actor)))
  const emailSendReady = await Promise.all(conversation.streams.map(async ({ stream: { endpoint } }) => {
    if (endpoint.status !== 'active' || endpoint.provider !== 'email') return false
    if (isPrivateOutboxBinding(endpoint.externalAccountId)) {
      if (endpoint.personalOwnerUserId !== actor.actor.actorId) return false
      const ready = outbox.get(endpoint.id)
        ?? privateOutboxSource(prisma, endpoint, actor.actor.actorId).then(Boolean, () => false)
      outbox.set(endpoint.id, ready)
      return ready
    }
    return sharedMailboxIsActive(endpoint)
  }))
  const canReply = canHandle && (endpoints.every(endpoint => endpoint.audience !== null)
    || conversation.assignedUserId === actor.actor.actorId)
    && conversation.streams.some(({ stream }, index) => {
      const { endpoint, customerAddress } = stream
      return endpoint.status === 'active'
      && (endpoint.provider === 'email'
        ? emailSendReady[index] === true
        : endpoint.provider === 'sms'
          ? SmsE164.safeParse(customerAddress).success && endpoint.smsAllocations[0]?.number.status === 'active'
            && endpoint.smsAllocations[0].number.routingReady && endpoint.smsAllocations[0].number.registrationReady
          // Nessie Support has no provider credential either: Nessie carries the answer.
          : endpoint.provider === 'web' || endpoint.provider === 'nessie'
            || (endpoint.provider === 'apple_business' && !stream.appleClosedAt
            && endpoint.grants.some(grant => grant.role === 'responder' || grant.role === 'manager'))
            || (endpoint.provider === 'whatsapp' && !!endpoint.whatsAppConnection?.subscribedAt)
            // A website chat has no provider credential: an active one sends.
            || ((endpoint.provider === 'facebook' || endpoint.provider === 'instagram')
              && endpoint.metaPageConnection?.status === 'active'))
    })
  const permissions = {
    canRead: true,
    canNote: canHandle,
    canClaim: !personal && canHandle,
    canAssign: !personal && canManage,
    canUpdateState: canHandle,
    canReply,
    canManage,
  }
  return { conversation, permissions }
}
