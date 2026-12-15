import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, KelpieOwner } from '@nessie/schemas'
import { loadUoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { resolveLiveEntitlementDecision, type ResolveLiveEntitlementsDeps,
  type LiveEntitlements } from './uoa-live-entitlements.js'
import { KelpieError } from './kelpie-records.js'

/** Trusted session/run identity plus fresh exact-team standing, never a profile/name join. */
export const resolveKelpieAccess = async (
  prisma: PrismaClient | Prisma.TransactionClient, actor: AuthorizedActionContext,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<{ owner: KelpieOwner; requesterUserId: string;
  entitlements: Extract<LiveEntitlements, { kind: 'uoa' }> }> => {
  const identity = actor.actionContext.uoaIdentity
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  const teamId = actor.tenant.teamId
  if (!settings || !identity || !userId || !teamId || actor.actionContext.agentCredentialId) {
    throw new KelpieError('KELPIE_IDENTITY_REQUIRED', 403, 'Kelpie requires your verified UOA account.')
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { uoaSub: true } })
  if (user?.uoaSub !== identity.subject) throw new KelpieError('KELPIE_IDENTITY_REQUIRED', 403, 'UOA identity changed.')
  const decision = await resolveLiveEntitlementDecision(prisma, {
    organizationId: actor.tenant.organizationId, userId, uoaIdentity: identity,
  }, { ...deps, settings })
  if (decision.status === 'unavailable') throw new KelpieError('KELPIE_AUTHORITY_UNAVAILABLE', 503, 'UOA is temporarily unavailable.')
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
    || !decision.entitlements.teamIds.includes(teamId)) {
    throw new KelpieError('KELPIE_TEAM_ACCESS_DENIED', 403, 'Your selected team is no longer available.')
  }
  return { owner: { issuer: settings.authBaseUrl, subject: identity.subject }, requesterUserId: userId,
    entitlements: decision.entitlements }
}
export const resolveKelpieOwner = async (
  prisma: PrismaClient | Prisma.TransactionClient, actor: AuthorizedActionContext,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<KelpieOwner> => (await resolveKelpieAccess(prisma, actor, deps)).owner
