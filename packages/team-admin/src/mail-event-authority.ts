import type { PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision, prepareSavedActorAuthority } from '@nessie/runtime'
import type { CommsSourceAuthorityDeps } from './comms-source-authority.js'
import { AuthorizedActionContextSchema, isAdminRole } from '@nessie/schemas'

/** Automated mail uses the existing UOA subject/epoch, never a local roster mirror. */
export const authorizeMailEvents = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string | null; teamId: string | null;
    requireManager?: boolean; sourceOrigin?: unknown },
  resolve: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision,
  deps: CommsSourceAuthorityDeps = {},
): Promise<'allowed' | 'denied' | 'unavailable'> => {
  const captured = AuthorizedActionContextSchema.safeParse(input.sourceOrigin)
  const userId = input.requireManager && captured.success ? captured.data.actionContext.effectiveUserId
    ?? (captured.data.actor.actorType === 'user' ? captured.data.actor.actorId : input.userId) : input.userId
  if (!userId) return 'denied'
  const teamId = input.teamId ?? (captured.success
    ? captured.data.tenant.teamId ?? captured.data.actionContext.teamId : undefined)
  const saved = teamId ? await prepareSavedActorAuthority(prisma, { origin: input.sourceOrigin,
    organizationId: input.organizationId, teamId, userId }, deps.humanAuthority) : null
  if (!saved) {
    const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
      select: { externalOrgId: true } })
    if (!organization || organization.externalOrgId) return 'denied'
  }
  const decision = saved ? await saved.consume(prisma, input.sourceOrigin)
    : await resolve(prisma, { organizationId: input.organizationId, userId })
  if (decision.status !== 'allowed') return decision.status === 'unavailable' ? 'unavailable' : 'denied'
  const entitlement = decision.entitlements
  if (entitlement.organizationId !== input.organizationId
    || entitlement.userId !== userId) return 'denied'
  if (entitlement.kind === 'uoa') {
    return (!input.teamId || entitlement.teamIds.includes(input.teamId))
      && (!input.requireManager || isAdminRole(entitlement.organizationRole)) ? 'allowed' : 'denied'
  }
  if (input.requireManager) {
    const member = await prisma.organizationMember.findFirst({
      where: { organizationId: input.organizationId, userId, deactivatedAt: null },
      select: { role: true },
    })
    if (!member || !isAdminRole(member.role)) return 'denied'
  }
  if (!input.teamId) return 'allowed'
  return await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId: input.teamId, userId } }, select: { id: true },
  }) ? 'allowed' : 'denied'
}
