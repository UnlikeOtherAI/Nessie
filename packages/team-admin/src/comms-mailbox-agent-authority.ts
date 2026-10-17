import type { Prisma, PrismaClient } from '@prisma/client'
import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision,
  type PreparedUoaEntitlementRead, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'

import { findAgentChannelRole } from './comms-channel-responder.js'
import { authorizeCommsEndpointMonitor, authorizeCommsEndpointReader } from './comms-endpoint-monitor.js'

/** Email delegation stands on both the current manager and the named, live monitor. */
export const commsMailboxAgentAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { endpointId: string; agentId: string; sending?: boolean },
  resolveEntitlements: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision,
): Promise<'allowed' | 'denied' | 'unavailable'> => {
  const [endpoint, role, agent] = await Promise.all([
    prisma.commsEndpoint.findUnique({ where: { id: input.endpointId },
      select: { id: true, provider: true, organizationId: true, teamId: true, monitorUserId: true, status: true } }),
    findAgentChannelRole(prisma, input),
    prisma.agent.findUnique({ where: { id: input.agentId }, select: {
      organizationId: true, teamId: true, visibility: true, agentKind: true,
      systemManaged: true, deletedAt: true, executionMode: true,
    } }),
  ])
  if (!endpoint || endpoint.provider !== 'email' || !role || !agent || !endpoint.monitorUserId
    || (input.sending && endpoint.status !== 'active')
    || agent.organizationId !== endpoint.organizationId || agent.teamId !== endpoint.teamId
    || agent.visibility !== 'team' || agent.agentKind !== 'shared' || agent.systemManaged
    || agent.deletedAt || agent.executionMode === 'external_mcp') return 'denied'
  const [manager, monitor] = await Promise.all([
    authorizeCommsEndpointReader(prisma, endpoint.id, role.grantorUserId, resolveEntitlements),
    authorizeCommsEndpointMonitor(prisma, endpoint.id, endpoint.monitorUserId, resolveEntitlements),
  ])
  if (manager === 'unavailable' || monitor === 'unavailable') return 'unavailable'
  return manager === 'allowed' && monitor === 'allowed' ? 'allowed' : 'denied'
}


export const resolveCommsMailboxAgentAuthority = async (
  prisma: PrismaClient,
  input: Parameters<typeof commsMailboxAgentAuthority>[1],
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<'allowed' | 'denied' | 'unavailable'> => await commsMailboxAgentAuthority(prisma, input,
  (client, principal) => resolveLiveEntitlementDecision(client, principal, deps))

export const authorizeCommsMailboxAgent = async (
  prisma: PrismaClient,
  input: Parameters<typeof commsMailboxAgentAuthority>[1],
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<boolean> => await resolveCommsMailboxAgentAuthority(prisma, input, deps) === 'allowed'

/** Prepare standing grantor/monitor UOA reads before a domain transaction takes Clients locks. */
export const prepareCommsMailboxAgentAuthority = async (
  prisma: PrismaClient, input: Parameters<typeof commsMailboxAgentAuthority>[1],
  deps: ResolveLiveEntitlementsDeps = {},
) => {
  const [endpoint, role] = await Promise.all([
    prisma.commsEndpoint.findUnique({ where: { id: input.endpointId }, select: {
      organizationId: true, monitorUserId: true,
    } }),
    findAgentChannelRole(prisma, input),
  ])
  const reads = new Map<string, PreparedUoaEntitlementRead | null>()
  if (endpoint && role && endpoint.monitorUserId) {
    const prepared = await Promise.all([...new Set([role.grantorUserId, endpoint.monitorUserId])].map(async userId =>
      [userId, await prepareUoaEntitlementRead(prisma, {
        organizationId: endpoint.organizationId, userId, allowStoredIdentity: true,
      }, deps)] as const))
    for (const [userId, receipt] of prepared) reads.set(userId, receipt)
  }
  const resolve: typeof resolveLiveEntitlementDecision = (client, principal) => {
    if (!endpoint || principal.organizationId !== endpoint.organizationId || !reads.has(principal.userId)) {
      return Promise.resolve({ status: 'denied' })
    }
    return resolveLiveEntitlementDecision(client, principal, { ...deps, preparedUoaRead: reads.get(principal.userId)! })
  }
  return (client: Prisma.TransactionClient) => commsMailboxAgentAuthority(client, input, resolve)
}
