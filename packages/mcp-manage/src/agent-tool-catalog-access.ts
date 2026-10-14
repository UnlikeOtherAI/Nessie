import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { type AuthorizedActionContext } from '@nessie/schemas'
import { loadAgentToolCatalog, type AgentToolCatalog } from '@nessie/team-admin'
import { loadMcpRunScopeContext, type buildMcpRunScopeContext } from './mcp-tool-access.js'
import { resolveMcpUserAccess, mcpRoleFromRoles } from './mcp-instances.js'

/** Member-safe connector metadata follows the same selected-team reach as Apps. */
export const loadAgentToolCatalogForActor = async (
  prisma: PrismaClient, actorContext: AuthorizedActionContext,
  runtimeContext?: Parameters<typeof buildMcpRunScopeContext>[1],
): Promise<AgentToolCatalog> => {
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actionContext.effectiveUserId
    ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null)
  const teamId = selectedTeamIdOf(actorContext.tenant)
  if (!isSelectedTeam(teamId)) return loadAgentToolCatalog(prisma, { organizationId })
  if (!userId) {
    if (!runtimeContext || actorContext.actor.actorType !== 'agent') return loadAgentToolCatalog(prisma, { organizationId })
    const scope = await loadMcpRunScopeContext(prisma, actorContext, { ...runtimeContext, selectedTeamId: teamId })
    if (!scope.accessibleChannelIds?.includes(runtimeContext.channelId)
      || !scope.accessibleTeamIds?.includes(teamId)) return loadAgentToolCatalog(prisma, { organizationId })
    return loadAgentToolCatalog(prisma, { organizationId, mcpReach: {
      userId: null, teamIds: scope.accessibleTeamIds, projectIds: scope.accessibleProjectIds ?? [],
      channelIds: scope.accessibleChannelIds,
    } })
  }
  let liveRole = actorContext.actor.actorType === 'user' ? mcpRoleFromRoles(actorContext.actor.roles) : undefined
  if (actorContext.actor.actorType === 'agent') {
    const live = await resolveLiveEntitlementDecision(prisma, { organizationId, userId,
      uoaIdentity: actorContext.actionContext.uoaIdentity })
    if (live.status !== 'allowed') throw new Error('The requesting person’s live authority cannot be verified')
    if (live.entitlements.kind === 'uoa') {
      if (!live.entitlements.teamIds.includes(teamId)) throw new Error('The requesting person no longer has this team')
      liveRole = mcpRoleFromRoles([live.entitlements.organizationRole])
    }
  }
  const access = await resolveMcpUserAccess(prisma, organizationId, userId, teamId,
    liveRole)
  if (access.organizationAuthorized === false) throw new Error('The requesting person’s live authority cannot be verified')
  return loadAgentToolCatalog(prisma, { organizationId, mcpReach: {
    userId, teamIds: access.teamIds, channelIds: access.channelIds, projectIds: access.projectIds,
  } })
}
