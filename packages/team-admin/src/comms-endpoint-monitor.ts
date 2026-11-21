import type { Prisma, PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { AuthorizedActionContextSchema, isAdminRole } from '@nessie/schemas'
import { prepareCommsSourceAuthority, CommsSourceAuthorityError,
  type CommsSourceAuthorityDeps } from './comms-source-authority.js'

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
      grantRequired: true,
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
  })
  if (decision.status !== 'allowed') return decision.status
  if (decision.entitlements.kind === 'uoa') {
    return (endpoint.grantRequired || isAdminRole(decision.entitlements.organizationRole))
      && decision.entitlements.teamIds.includes(endpoint.teamId) ? 'allowed' : 'denied'
  }
  const organizationMember = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: {
      organizationId: endpoint.organizationId, userId,
    } },
    select: { role: true, deactivatedAt: true },
  })
  if (!organizationMember || organizationMember.deactivatedAt
    || (!endpoint.grantRequired && !isAdminRole(organizationMember.role))) return 'denied'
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

/** The monitor is a target of a saved designation, never an impersonated authorizer. */
export const prepareCommsEndpointMonitor = async (
  prisma: PrismaClient, endpointId: string, deps: CommsSourceAuthorityDeps,
) => {
  const endpoint = await prisma.commsEndpoint.findUnique({ where: { id: endpointId }, select: {
    organizationId: true, teamId: true, monitorUserId: true,
    monitorAuthorizationOrigin: true, monitorAuthorityRevision: true,
  } })
  if (!endpoint?.monitorUserId) throw new CommsSourceAuthorityError('denied')
  const original = AuthorizedActionContextSchema.safeParse(endpoint.monitorAuthorizationOrigin)
  const designator = original.success ? original.data.actionContext.effectiveUserId
    ?? (original.data.actor.actorType === 'user' ? original.data.actor.actorId : null)
    : endpoint.monitorUserId
  if (!designator) throw new CommsSourceAuthorityError('denied')
  const consume = await prepareCommsSourceAuthority(prisma, { organizationId: endpoint.organizationId,
    teamId: endpoint.teamId, userId: designator }, endpoint.monitorAuthorizationOrigin, deps, true)
  return async (tx: Prisma.TransactionClient): Promise<'allowed' | 'denied' | 'unavailable'> => {
    const current = await tx.commsEndpoint.findUnique({ where: { id: endpointId }, select: {
      organizationId: true, teamId: true, monitorUserId: true,
    monitorAuthorizationOrigin: true, monitorAuthorityRevision: true,
      status: true, grantRequired: true, mailboxConnection: { select: { status: true, teamId: true } },
      grants: { where: { userId: { in: [designator, endpoint.monitorUserId!] }, role: 'manager' },
        select: { userId: true } },
    } })
    if (!current || current.organizationId !== endpoint.organizationId || current.teamId !== endpoint.teamId
      || current.monitorUserId !== endpoint.monitorUserId
      || current.monitorAuthorityRevision !== endpoint.monitorAuthorityRevision || !['active', 'read_only'].includes(current.status)
      || current.mailboxConnection?.status !== 'active' || current.mailboxConnection.teamId !== current.teamId
      || ![designator, endpoint.monitorUserId!].every(id => current.grants.some(grant => grant.userId === id))) return 'denied'
    let source
    try { source = await consume(tx, current.monitorAuthorizationOrigin) } catch (error) {
      if (error instanceof CommsSourceAuthorityError) return error.status
      throw error
    }
    if (source.decision.entitlements.kind === 'uoa') {
      return (current.grantRequired || isAdminRole(source.decision.entitlements.organizationRole))
        && source.members?.some(member => member.userId === current.monitorUserId
          && (current.grantRequired || isAdminRole(member.role)))
        ? 'allowed' : 'denied'
    }
    const target = await tx.organizationMember.findUnique({ where: { organizationId_userId: {
      organizationId: current.organizationId, userId: current.monitorUserId! } },
    select: { role: true, deactivatedAt: true } })
    const team = await tx.teamMember.findUnique({ where: { teamId_userId: {
      teamId: current.teamId, userId: current.monitorUserId! } }, select: { id: true } })
    return target && !target.deactivatedAt && (current.grantRequired || isAdminRole(target.role)) && team
      ? 'allowed' : 'denied'
  }
}
