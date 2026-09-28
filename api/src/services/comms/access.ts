import type { PrismaClient } from '@prisma/client'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

const isHuman = (actor: AuthorizedActionContext): boolean => actor.actor.actorType === 'user'

/** Resolve every team this request may see, independently of the active team claim. */
export const visibleCommsTeamIds = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<string[]> => {
  if (!isHuman(actor)) return []
  const organizationId = actor.tenant.organizationId
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { externalOrgId: true },
  })
  if (!org) return []
  if (isAdminActor(actor)) {
    const teams = await prisma.team.findMany({
      where: { project: { organizationId } },
      select: { id: true },
    })
    return teams.map((team) => team.id)
  }
  if (org.externalOrgId) {
    // Admission fetched these from UOA for this request. A missing live result
    // cannot fall back to durable TeamMember copies.
    const externalTeamIds = Object.keys(actor.actionContext.uoaTeamRoles ?? {})
    if (externalTeamIds.length === 0) return []
    const teams = await prisma.team.findMany({
      where: {
        project: { organizationId },
        externalOrgId: org.externalOrgId,
        externalTeamId: { in: externalTeamIds },
      },
      select: { id: true },
    })
    return teams.map((team) => team.id)
  }
  const memberships = await prisma.teamMember.findMany({
    where: {
      userId: actor.actor.actorId,
      team: { project: { organizationId } },
    },
    select: { teamId: true },
  })
  return memberships.map((row) => row.teamId)
}

export const visibleCommsEndpointIds = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<string[]> => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  if (teamIds.length === 0) return []
  const endpoints = await prisma.commsEndpoint.findMany({
    where: { organizationId: actor.tenant.organizationId, teamId: { in: teamIds } },
    select: { id: true },
  })
  return endpoints.map((endpoint) => endpoint.id)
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
        include: { mailboxConnection: { select: { status: true } } },
      } } } } },
    },
  })
  if (!conversation || conversation.streams.length === 0) return null
  if (conversation.streams.some((link) => !visibleEndpointIds.has(link.stream.endpointId))) {
    return null
  }
  const canReply = conversation.streams.some((link) =>
    link.stream.endpoint.provider === 'email'
    && link.stream.endpoint.status === 'active'
    && link.stream.endpoint.mailboxConnection?.status === 'active',
  )
  const permissions = {
    canRead: true,
    canNote: true,
    canClaim: true,
    canAssign: true,
    canUpdateState: true,
    canReply,
  }
  return { conversation, permissions }
}
