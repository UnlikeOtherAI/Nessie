import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { isAdminRole } from '@nessie/schemas'
import { isSelectedTeam, mcpInstanceReachWhere } from '@nessie/db'
import { resolveMcpUserAccess } from './mcp-user-access.js'

/** The same admitted parent-instance boundary for discovery and review, including owners. */
export const mcpRegistryVisibilityWhere = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  review = false,
): Promise<Prisma.ToolRegistryEntryWhereInput> => {
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (!userId || !isSelectedTeam(teamId)
    || actor.tenant.teamId && actor.actionContext.teamId && actor.tenant.teamId !== actor.actionContext.teamId) {
    return { id: { in: [] } }
  }
  const access = await resolveMcpUserAccess(prisma, organizationId, userId, teamId, undefined, actor)
  if (!access.organizationAuthorized) return { id: { in: [] } }
  const instance: Prisma.McpServerInstanceWhereInput = {
    organizationId,
    ...(review && !isAdminRole(access.role)
      ? { scopeType: 'user', scopeId: userId }
      : mcpInstanceReachWhere({ userId, ...access })),
  }
  return {
    AND: [
      { OR: [{ organizationId }, { organizationId: null }] },
      { OR: [
        ...(!review ? [{ mcpInstanceId: null, handlerKind: { not: 'mcp' } }] : []),
        { mcpInstance: { is: instance } },
      ] },
    ],
  }
}
