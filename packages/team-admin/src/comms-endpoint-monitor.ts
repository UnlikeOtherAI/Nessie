import type { Prisma, PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { isAdminRole } from '@nessie/schemas'

/** A shared-mail reader needs their own manager grant and live team authority. */
export const authorizeCommsEndpointReader = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  endpointId: string,
  userId: string,
  resolveEntitlements: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision,
  namedMonitor = false,
): Promise<'allowed' | 'denied' | 'unavailable'> => {
  const endpoint = await prisma.commsEndpoint.findUnique({
    where: { id: endpointId },
    select: {
      organizationId: true,
      teamId: true,
      monitorUserId: true,
      status: true,
      mailboxConnection: { select: { status: true, teamId: true } },
      grants: {
        where: { userId, role: 'manager' },
        select: { id: true },
      },
    },
  })
  if (
    !endpoint
    || (namedMonitor && endpoint.monitorUserId !== userId)
    || !['active', 'read_only'].includes(endpoint.status)
    || endpoint.mailboxConnection?.teamId !== endpoint.teamId
    || endpoint.mailboxConnection.status !== 'active'
    || endpoint.grants.length === 0
  ) return 'denied'

  const decision = await resolveEntitlements(prisma, {
    organizationId: endpoint.organizationId,
    userId,
    allowStoredIdentity: true,
  })
  if (decision.status !== 'allowed') return decision.status
  if (decision.entitlements.kind === 'uoa') {
    return isAdminRole(decision.entitlements.organizationRole)
      && decision.entitlements.teamIds.includes(endpoint.teamId) ? 'allowed' : 'denied'
  }
  const organizationMember = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: {
      organizationId: endpoint.organizationId, userId,
    } },
    select: { role: true, deactivatedAt: true },
  })
  if (!organizationMember || organizationMember.deactivatedAt
    || !isAdminRole(organizationMember.role)) return 'denied'
  const membership = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId: endpoint.teamId, userId } },
    select: { id: true },
  })
  return membership ? 'allowed' : 'denied'
}

/** Automated intake must use exactly the configured manager monitor. */
export const authorizeCommsEndpointMonitor = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  endpointId: string,
  monitorUserId: string,
  resolveEntitlements: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision,
): Promise<'allowed' | 'denied' | 'unavailable'> =>
  authorizeCommsEndpointReader(prisma, endpointId, monitorUserId, resolveEntitlements, true)
