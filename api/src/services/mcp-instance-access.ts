import { selectedTeamIdOf } from '@nessie/db'
import {
  canAccessInstanceScope,
  mcpRoleFromRoles,
  resolveMcpUserAccess,
  type McpUserAccess,
} from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

export const requestMcpAccess = (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<McpUserAccess> =>
  resolveMcpUserAccess(
    prisma,
    actor.tenant.organizationId,
    actor.actor.actorId,
    selectedTeamIdOf(actor.tenant),
    mcpRoleFromRoles(actor.actor.roles),
    actor,
  )

export const canAccessRequestInstance = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  instance: { scopeType: string; scopeId: string },
): Promise<boolean> =>
  canAccessInstanceScope(
    await requestMcpAccess(prisma, actor),
    actor.actor.actorId,
    instance.scopeType,
    instance.scopeId,
  )
