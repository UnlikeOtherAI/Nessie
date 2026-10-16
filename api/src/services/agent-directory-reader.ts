import type { PrismaClient } from '@prisma/client'
import { liveEntitlementsMatchReader, resolveLiveEntitlements, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import type { AgentEntitlementScope } from '@nessie/team-admin'
import { requestUoaReadOf } from './request-uoa-read.js'

/** List and owning detail share the same current reader before the agent predicate. */
export const agentDirectoryScope = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<AgentEntitlementScope | null> => {
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const teamId = selectedTeamIdOf(actor.tenant)
  const live = await resolveLiveEntitlements(prisma, {
    organizationId, userId, uoaIdentity: actor.actionContext.uoaIdentity, uoaReadScope: requestUoaReadOf(actor),
  }, deps)
  if (!liveEntitlementsMatchReader(live, organizationId, userId, teamId)) return null
  return {
    organizationId, teamId, userId, includeSystemManaged: true,
    includeUnbound: live.kind === 'uoa'
      ? live.organizationRole === 'owner' || live.organizationRole === 'admin' : isAdminActor(actor),
    uoaMembershipVerified: live.kind === 'uoa',
  }
}
