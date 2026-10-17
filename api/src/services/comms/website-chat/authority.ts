import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import {
  hasLiveTeamEntitlement, prepareUoaEntitlementRead, resolveLiveEntitlementDecision,
  PreparedUoaReadExpired, UoaEntitlementAuthorizationError,
  type PreparedUoaEntitlementRead, type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'

export type WebsiteChatAuthority = {
  actor: AuthorizedActionContext
  authorizationRead: PreparedUoaEntitlementRead | null
}

const receiptFailure = (error: unknown): never => {
  if (error instanceof PreparedUoaReadExpired) throw new UoaEntitlementAuthorizationError('unavailable')
  throw error
}

/** Prepare immediately before a mutation; the canonical receipt never performs I/O under a lock. */
export const prepareWebsiteChatAuthority = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, deps: ResolveLiveEntitlementsDeps = {},
): Promise<WebsiteChatAuthority> => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) throw new UoaEntitlementAuthorizationError('denied')
  const authorizationRead = await prepareUoaEntitlementRead(prisma, {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
    uoaIdentity: actor.actionContext.uoaIdentity,
  }, deps)
  const authority = { actor, authorizationRead }
  await assertWebsiteChatAuthority(prisma, authority)
  return authority
}

/** Current exact-team standing and administrator role; call again after the mutation's locks. */
export const assertWebsiteChatAuthority = async (
  client: PrismaClient | Prisma.TransactionClient, { actor, authorizationRead }: WebsiteChatAuthority,
): Promise<void> => {
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const teamId = actor.tenant.teamId
  if (actor.actor.actorType !== 'user' || !teamId || !await hasLiveTeamEntitlement(client, {
    organizationId, teamId, userId, uoaIdentity: actor.actionContext.uoaIdentity,
  }, { preparedUoaRead: authorizationRead }).catch(receiptFailure)) throw new UoaEntitlementAuthorizationError('denied')
  const decision = await resolveLiveEntitlementDecision(client, {
    organizationId, userId, uoaIdentity: actor.actionContext.uoaIdentity,
  }, { preparedUoaRead: authorizationRead }).catch(receiptFailure)
  if (decision.status !== 'allowed') throw new UoaEntitlementAuthorizationError(decision.status)
  const role = decision.entitlements.kind === 'uoa' ? decision.entitlements.organizationRole
    : (await client.organizationMember.findFirst({ where: { organizationId, userId, deactivatedAt: null },
      select: { role: true } }))?.role
  if (!isAdminRole(role)) throw new UoaEntitlementAuthorizationError('denied')
}

/** Product manager grants are independent of team standing and must still exist under the endpoint lock. */
export const assertWebsiteChatEndpointAuthority = async (
  client: PrismaClient | Prisma.TransactionClient, authority: WebsiteChatAuthority, endpointId: string,
): Promise<void> => {
  await assertWebsiteChatAuthority(client, authority)
  const { actor } = authority
  const endpoint = await client.commsEndpoint.findFirst({ where: {
    id: endpointId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
    provider: 'web', grants: { some: { userId: actor.actor.actorId, role: 'manager' } },
  }, select: { id: true } })
  if (!endpoint) throw new UoaEntitlementAuthorizationError('denied')
}
