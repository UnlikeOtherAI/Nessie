import { commsEndpointAuthorityBindingAllowed, type CommsEndpointAuthorityBinding } from './comms-endpoint-authority-binding.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole } from '@nessie/schemas'
import { prepareCommsSourceAuthority, CommsSourceAuthorityError, type CommsSourceAuthorityDeps } from './comms-source-authority.js'

import { findAgentChannelRole } from './comms-channel-responder.js'
import { prepareCommsEndpointMonitor } from './comms-endpoint-monitor.js'

export type CommsMailboxAgentAuthorityInput = { endpointId: string; agentId: string; sending?: boolean;
  expectedBinding?: CommsEndpointAuthorityBinding | null }

/** Direct reads and prepared mutations share the same original source admission. */
export const commsMailboxAgentAuthority = async (
  prisma: PrismaClient, input: CommsMailboxAgentAuthorityInput, deps: CommsSourceAuthorityDeps = {},
): Promise<'allowed' | 'denied' | 'unavailable'> =>
  (await prepareCommsMailboxAgentAuthority(prisma, input, deps))(prisma)

export const authorizeCommsMailboxAgent = async (
  prisma: PrismaClient, input: CommsMailboxAgentAuthorityInput, deps: CommsSourceAuthorityDeps = {},
): Promise<boolean> => await commsMailboxAgentAuthority(prisma, input, deps) === 'allowed'

/** Prepare the saved grantor and monitor designator independently before Clients locks. */
export const prepareCommsMailboxAgentAuthority = async (
  prisma: PrismaClient, input: CommsMailboxAgentAuthorityInput,
  deps: CommsSourceAuthorityDeps = {},
) => {
  const [endpoint, role] = await Promise.all([
    prisma.commsEndpoint.findUnique({ where: { id: input.endpointId }, select: {
      organizationId: true, teamId: true, provider: true, monitorUserId: true,
    } }), findAgentChannelRole(prisma, input),
  ])
  if (!endpoint || endpoint.provider !== 'email' || !role || !endpoint.monitorUserId
    || !await commsEndpointAuthorityBindingAllowed(prisma, { ...input,
      organizationId: endpoint.organizationId, teamId: endpoint.teamId })) {
    return async (_tx: Prisma.TransactionClient) => 'denied' as const
  }
  const [grantor, monitor] = await Promise.all([
    prepareCommsSourceAuthority(prisma, { organizationId: endpoint.organizationId,
      teamId: endpoint.teamId, userId: role.grantorUserId }, role.authorizationOrigin, deps),
    prepareCommsEndpointMonitor(prisma, input.endpointId, deps),
  ])
  return async (tx: Prisma.TransactionClient): Promise<'allowed' | 'denied' | 'unavailable'> => {
    const [current, currentRole, agent, grant] = await Promise.all([
      tx.commsEndpoint.findUnique({ where: { id: input.endpointId }, select: {
        organizationId: true, teamId: true, provider: true, status: true, monitorUserId: true, grantRequired: true,
      } }), findAgentChannelRole(tx, input),
      tx.agent.findUnique({ where: { id: input.agentId }, select: {
        organizationId: true, teamId: true, visibility: true, agentKind: true,
        systemManaged: true, deletedAt: true, executionMode: true,
      } }),
      tx.commsEndpointGrant.findUnique({ where: { endpointId_userId: {
        endpointId: input.endpointId, userId: role.grantorUserId } }, select: { role: true } }),
    ])
    if (!current || current.organizationId !== endpoint.organizationId || current.teamId !== endpoint.teamId
      || current.provider !== 'email' || current.monitorUserId !== endpoint.monitorUserId
      || !['active', 'read_only'].includes(current.status) || input.sending && current.status !== 'active'
      || !currentRole || currentRole.grantorUserId !== role.grantorUserId
      || currentRole.questionRevision !== role.questionRevision || currentRole.accessId !== role.accessId
      || currentRole.mode !== role.mode || grant?.role !== 'manager'
      || !agent || agent.organizationId !== endpoint.organizationId || agent.teamId !== endpoint.teamId
      || agent.visibility !== 'team' || agent.agentKind !== 'shared' || agent.systemManaged
      || agent.deletedAt || agent.executionMode === 'external_mcp') return 'denied'
    if (!await commsEndpointAuthorityBindingAllowed(tx, { ...input,
      organizationId: endpoint.organizationId, teamId: endpoint.teamId })) return 'denied'
    let source
    try { source = await grantor(tx, currentRole.authorizationOrigin) } catch (error) {
      if (error instanceof CommsSourceAuthorityError) return error.status
      throw error
    }
    if (!current.grantRequired && source.decision.entitlements.kind === 'uoa'
      && !isAdminRole(source.decision.entitlements.organizationRole)) {
      return 'denied'
    }
    if (!current.grantRequired && source.decision.entitlements.kind === 'local') {
      const member = await tx.organizationMember.findUnique({ where: { organizationId_userId: {
        organizationId: endpoint.organizationId, userId: role.grantorUserId } }, select: { role: true } })
      if (!isAdminRole(member?.role)) return 'denied'
    }
    return monitor(tx)
  }
}
