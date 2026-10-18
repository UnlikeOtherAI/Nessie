import { randomUUID } from 'node:crypto'
import { AuthorizedActionContextSchema, UoaSessionIdentitySchema } from '@nessie/schemas'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { callActionSubscriptionDigest, CallAuthorityError, type CallActionTokenClaims,
  type CallActorScope } from '@nessie/team-admin'
import type { RouteDeps } from '../routes/types.js'

/** Restore only this endpoint's captured source; a newer login cannot redeem an old action. */
export const prepareCallActionAuthority = async (
  deps: Pick<RouteDeps, 'prisma' | 'humanAuthority'>, claims: CallActionTokenClaims,
): Promise<CallActorScope> => {
  const endpoint = await deps.prisma.webPushSubscription.findUnique({ where: { id: claims.endpointId } })
  if (!endpoint || endpoint.inactiveAt || endpoint.userId !== claims.userId
    || endpoint.organizationId !== claims.organizationId
    || callActionSubscriptionDigest(endpoint) !== claims.sourceDigest) throw new CallAuthorityError('denied')
  const identity = endpoint.uoaIdentity === null ? undefined : UoaSessionIdentitySchema.parse(endpoint.uoaIdentity)
  const original = AuthorizedActionContextSchema.parse({ actor: { actorId: claims.userId, actorType: 'user' },
    tenant: { organizationId: claims.organizationId, teamId: claims.teamId }, actionContext: {
      requestId: randomUUID(), purpose: 'call.respond', ...(identity ? { uoaIdentity: identity } : {}),
    } })
  const prepared = await prepareActorHumanAuthority(deps.humanAuthority, original)
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) {
    throw new CallAuthorityError(prepared.decision.status === 'unavailable' ? 'unavailable' : 'denied')
  }
  return { organizationId: claims.organizationId, teamId: claims.teamId,
    userId: claims.userId, sourceActor: prepared.actorContext }
}
