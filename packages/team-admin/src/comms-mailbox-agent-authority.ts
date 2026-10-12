import type { PrismaClient } from '@prisma/client'

import { findAgentChannelRole } from './comms-channel-responder.js'
import { authorizeCommsEndpointMonitor, authorizeCommsEndpointReader } from './comms-endpoint-monitor.js'

/** Email delegation stands on both the current manager and the named, live monitor. */
export const commsMailboxAgentAuthority = async (
  prisma: PrismaClient,
  input: { endpointId: string; agentId: string; sending?: boolean },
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
    authorizeCommsEndpointReader(prisma, endpoint.id, role.grantorUserId),
    authorizeCommsEndpointMonitor(prisma, endpoint.id, endpoint.monitorUserId),
  ])
  if (manager === 'unavailable' || monitor === 'unavailable') return 'unavailable'
  return manager === 'allowed' && monitor === 'allowed' ? 'allowed' : 'denied'
}


export const authorizeCommsMailboxAgent = async (
  prisma: PrismaClient,
  input: Parameters<typeof commsMailboxAgentAuthority>[1],
): Promise<boolean> => await commsMailboxAgentAuthority(prisma, input) === 'allowed'
