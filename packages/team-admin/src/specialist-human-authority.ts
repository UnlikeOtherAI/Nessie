import { SpecialistAuthorityUnavailableError } from './specialist-authority-errors.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority, liveEntitlementsMatchReader, resolveLiveEntitlements,
  type LiveEntitlements } from '@nessie/runtime'

/** Shared specialist/job reader: carried original custody is consumed before product ACLs. */
export async function specialistHumanEntitlements(db: PrismaClient | Prisma.TransactionClient,
  context: AuthorizedActionContext, verified?: LiveEntitlements): Promise<LiveEntitlements> {
  const organizationId = context.tenant.organizationId, userId = context.actor.actorId
  const teamId = context.tenant.teamId ?? context.actionContext.teamId
  if (context.actor.actorType !== 'user' || context.tenant.teamId && context.actionContext.teamId
    && context.tenant.teamId !== context.actionContext.teamId
    || context.actionContext.effectiveUserId && context.actionContext.effectiveUserId !== userId) return { kind: 'denied' }
  if (verified) return liveEntitlementsMatchReader(verified, organizationId, userId, teamId)
    ? verified : { kind: 'denied' }
  const current = await consumeActorHumanAuthority(db, context)
  if (current.status === 'allowed') return current.entitlements
  if (current.status === 'unavailable' || current.status === 'expired'
    && context.actionContext.uoaIdentity) throw new SpecialistAuthorityUnavailableError()
  // The no-resolver path admits only genuinely unbound local membership. It cannot
  // recover a UOA proof from a role, a profile, or a later successful sign-in.
  if (current.status !== 'expired') return { kind: 'denied' }
  return resolveLiveEntitlements(db, { organizationId, userId,
    ...(context.actionContext.uoaIdentity ? { uoaIdentity: context.actionContext.uoaIdentity } : {}) })
}
