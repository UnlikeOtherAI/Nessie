import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, isSelectedTeam, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { listLiveTeamPeople } from '@nessie/team-admin'
import { requestMcpAccess } from './instance-access.js'

/** Recipient IDs for an override, inside the selected team even on an org install. */
export const credentialPrincipalAccess = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<(principalType: string, principalId: string) => boolean> => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!isSelectedTeam(teamId)) {
    return (type, id) => type === 'user' && id === actor.actor.actorId
      || type === 'organization' && id === actor.tenant.organizationId
  }
  const [access, people, agents] = await Promise.all([
    requestMcpAccess(prisma, actor),
    listLiveTeamPeople(prisma, { organizationId: actor.tenant.organizationId, teamId,
      uoaIdentity: actor.actionContext.uoaIdentity }),
    prisma.agent.findMany({ where: { organizationId: actor.tenant.organizationId,
      ...agentWorkingInTeamWhere(teamId, teamViewerOf(actor)) }, select: { id: true } }),
  ])
  const users = new Set([actor.actor.actorId, ...people.map((person) => person.userId)])
  const agentIds = new Set(agents.map((agent) => agent.id))
  return (type, id) => {
    switch (type) {
      case 'user': return users.has(id)
      case 'organization': return id === actor.tenant.organizationId
      case 'team': return access.teamIds.includes(id)
      case 'project': return access.projectIds.includes(id)
      case 'channel': return access.channelIds.includes(id)
      case 'agent': return agentIds.has(id)
      default: return false
    }
  }
}
