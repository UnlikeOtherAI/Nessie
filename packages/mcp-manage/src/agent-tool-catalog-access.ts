import type { PrismaClient } from '@prisma/client'
import { type AuthorizedActionContext } from '@nessie/schemas'
import { loadAgentToolCatalog, type AgentToolCatalog } from '@nessie/team-admin'
import { resolveMcpUserAccess, mcpRoleFromRoles } from './mcp-instances.js'

/** Member-safe connector metadata follows the same selected-team reach as Apps. */
export const loadAgentToolCatalogForActor = async (
  prisma: PrismaClient, actorContext: AuthorizedActionContext,
): Promise<AgentToolCatalog> => {
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actionContext.effectiveUserId
    ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null)
  const teamId = actorContext.tenant.teamId
  if (!userId || !teamId) return loadAgentToolCatalog(prisma, { organizationId })
  const access = await resolveMcpUserAccess(prisma, organizationId, userId, teamId,
    actorContext.actor.actorType === 'user' ? mcpRoleFromRoles(actorContext.actor.roles ?? []) : undefined)
  return loadAgentToolCatalog(prisma, { organizationId, mcpReach: {
    userId, teamIds: access.teamIds, channelIds: access.channelIds, projectIds: access.projectIds,
  } })
}
