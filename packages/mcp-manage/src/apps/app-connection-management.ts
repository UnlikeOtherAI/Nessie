import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext, McpServerScopeType } from '@nessie/schemas'

import {
  canManageInstanceScope,
  resolveMcpUserAccess,
  mcpRoleFromRoles,
  type McpUserAccess,
} from '../mcp-instances.js'

type AppConnectionManagementContext = {
  actorContext: AuthorizedActionContext
  /** A detail read can share the access it already resolved for visibility. */
  access?: McpUserAccess
  prisma: PrismaClient
}

/**
 * The one authorisation predicate for an account-management control on
 * `/admin/apps`. It resolves current local membership or the original admitted
 * UOA role, matching the disconnect write, so the control and write agree.
 */
export const canManageAppConnectionScope = async (
  context: AppConnectionManagementContext,
  scopeType: McpServerScopeType,
  scopeId: string,
): Promise<boolean> => {
  const { actorContext, prisma } = context
  const access = context.access ?? await resolveMcpUserAccess(
    prisma,
    actorContext.tenant.organizationId,
    actorContext.actor.actorId,
    selectedTeamIdOf(actorContext.tenant),
    mcpRoleFromRoles(actorContext.actor.roles),
    actorContext,
  )
  return canManageInstanceScope(access, actorContext.actor.actorId, scopeType, scopeId)
}
