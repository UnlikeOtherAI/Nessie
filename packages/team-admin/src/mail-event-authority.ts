import type { PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { isAdminRole } from '@nessie/schemas'

/** Automated mail uses the existing UOA subject/epoch, never a local roster mirror. */
export const authorizeMailEvents = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string | null; teamId: string | null; requireManager?: boolean },
  resolve: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision,
): Promise<'allowed' | 'denied' | 'unavailable'> => {
  if (!input.userId) return 'denied'
  const decision = await resolve(prisma, {
    organizationId: input.organizationId, userId: input.userId, allowStoredIdentity: true,
  })
  if (decision.status !== 'allowed') return decision.status
  const entitlement = decision.entitlements
  if (entitlement.organizationId !== input.organizationId
    || entitlement.userId !== input.userId) return 'denied'
  if (entitlement.kind === 'uoa') {
    return (!input.teamId || entitlement.teamIds.includes(input.teamId))
      && (!input.requireManager || isAdminRole(entitlement.organizationRole)) ? 'allowed' : 'denied'
  }
  if (input.requireManager) {
    const member = await prisma.organizationMember.findFirst({
      where: { organizationId: input.organizationId, userId: input.userId, deactivatedAt: null },
      select: { role: true },
    })
    if (!member || !isAdminRole(member.role)) return 'denied'
  }
  if (!input.teamId) return 'allowed'
  return await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId: input.teamId, userId: input.userId } }, select: { id: true },
  }) ? 'allowed' : 'denied'
}
