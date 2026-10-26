import { channelInTeamWhere } from '@nessie/db'
import { isProjectAccessibleToUser } from '@nessie/team-admin'
import { isAdminRole, type AuthorizedActionContext, type CommsContactAgentRequest } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

/** Internal Task work needs a human's bound project conversation, not an outbound customer channel. */
export const clientTaskAgentHasAuthority = async (prisma: PrismaClient, request: CommsContactAgentRequest,
  sponsor: AuthorizedActionContext, threadId: string): Promise<boolean> => {
  const teamId = sponsor.tenant.teamId
  if (!teamId) return false
  const [agent, thread] = await Promise.all([
    prisma.agent.findUnique({ where: { id: request.agentId }, select: { toolPolicy: true } }),
    prisma.thread.findFirst({ where: { id: threadId, channel: { organizationId: sponsor.tenant.organizationId,
      AND: [channelInTeamWhere(teamId)], projectId: { not: null }, type: { not: 'dm' },
      deletedAt: null, archivedAt: null, agentBindings: { some: { agentId: request.agentId } } } },
    select: { channelId: true, channel: { select: { projectId: true } } } }),
  ])
  const policy = agent?.toolPolicy
  if (!policy || typeof policy !== 'object' || Array.isArray(policy) || policy['clients_tasks'] !== true
    || !thread?.channel.projectId || request.actorContext.actionContext.channelId !== thread.channelId) return false
  return isProjectAccessibleToUser(prisma, { organizationId: sponsor.tenant.organizationId, teamId,
    userId: sponsor.actor.actorId, isOrganizationAdmin: sponsor.actor.roles?.some(isAdminRole) ?? false },
  thread.channel.projectId)
}
