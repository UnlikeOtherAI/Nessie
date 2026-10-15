import type { Prisma, PrismaClient } from '@prisma/client'
import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'

import { findAgentChannelRole, commsAgentRoleAuthorized } from './comms-channel-responder.js'
import { prepareCommsMailboxAgentAuthority } from './comms-mailbox-agent-authority.js'
import { smsAgentGrantAuthorized } from './sms-agent-authority.js'

export type CommsAgentEndpointAuthorityInput = {
  endpointId: string; organizationId: string; teamId: string; agentId: string
}

const deny = async (_tx: Prisma.TransactionClient): Promise<boolean> => false

/** Prepare remote standing before taking Clients locks, then recheck provider authority under those locks. */
export const prepareCommsAgentEndpointAuthority = async (
  prisma: PrismaClient,
  input: CommsAgentEndpointAuthorityInput,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<(tx: Prisma.TransactionClient) => Promise<boolean>> => {
  const [endpoint, role] = await Promise.all([
    prisma.commsEndpoint.findUnique({ where: { id: input.endpointId }, select: {
      organizationId: true, teamId: true, provider: true, status: true,
    } }),
    findAgentChannelRole(prisma, input),
  ])
  if (!endpoint || !role || endpoint.organizationId !== input.organizationId || endpoint.teamId !== input.teamId
    || endpoint.status === 'disconnected') return deny

  const grantorUserId = role.grantorUserId
  const emailAuthority = endpoint.provider === 'email'
    ? await prepareCommsMailboxAgentAuthority(prisma, input, deps) : null
  const smsRead = endpoint.provider === 'sms'
    ? await prepareUoaEntitlementRead(prisma, {
      organizationId: input.organizationId, userId: grantorUserId, allowStoredIdentity: true,
    }, deps) : null
  const resolveSms: typeof resolveLiveEntitlementDecision = (client, principal) => {
    if (principal.organizationId !== input.organizationId || principal.userId !== grantorUserId) {
      return Promise.resolve({ status: 'denied' })
    }
    return resolveLiveEntitlementDecision(client, principal, { ...deps, preparedUoaRead: smsRead })
  }

  return async (tx) => {
    const [currentEndpoint, currentRole, agent] = await Promise.all([
      tx.commsEndpoint.findUnique({ where: { id: input.endpointId }, select: {
        organizationId: true, teamId: true, provider: true, status: true,
      } }),
      findAgentChannelRole(tx, input),
      tx.agent.findUnique({ where: { id: input.agentId }, select: {
        organizationId: true, teamId: true, visibility: true, agentKind: true,
        systemManaged: true, deletedAt: true, executionMode: true,
      } }),
    ])
    if (!currentEndpoint || currentEndpoint.organizationId !== input.organizationId
      || currentEndpoint.teamId !== input.teamId || currentEndpoint.provider !== endpoint.provider
      || currentEndpoint.status === 'disconnected' || !currentRole
      || currentRole.grantorUserId !== grantorUserId || !agent
      || agent.organizationId !== input.organizationId || agent.teamId !== input.teamId
      || agent.visibility !== 'team' || agent.agentKind !== 'shared' || agent.systemManaged
      || agent.deletedAt || agent.executionMode === 'external_mcp') return false

    if (currentEndpoint.provider === 'sms') return smsAgentGrantAuthorized(tx, {
      endpointId: input.endpointId, organizationId: input.organizationId,
      grantedByUserId: grantorUserId,
    }, resolveSms)
    if (currentEndpoint.provider === 'email') return await emailAuthority?.(tx) === 'allowed'
    return commsAgentRoleAuthorized(tx, {
      endpointId: input.endpointId, organizationId: input.organizationId,
      grantedByUserId: grantorUserId,
    })
  }
}
