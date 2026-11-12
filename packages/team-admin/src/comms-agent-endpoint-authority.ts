import { commsEndpointAuthorityBindingAllowed,
    type CommsEndpointAuthorityBinding } from './comms-endpoint-authority-binding.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { prepareCommsSourceAuthority, CommsSourceAuthorityError,
    type CommsSourceAuthorityDeps } from './comms-source-authority.js'

import { findAgentChannelRole, commsAgentRoleAuthorized } from './comms-channel-responder.js'
import { prepareCommsMailboxAgentAuthority } from './comms-mailbox-agent-authority.js'
import { smsAgentGrantAuthorized } from './sms-agent-authority.js'

export type CommsAgentEndpointAuthorityInput = {
  endpointId: string; organizationId: string; teamId: string; agentId: string; sending?: boolean;
  expectedBinding?: CommsEndpointAuthorityBinding | null
}

const deny = async (_tx: Prisma.TransactionClient): Promise<boolean> => false

/** Prepare remote standing before taking Clients locks, then recheck provider authority under those locks. */
export const prepareCommsAgentEndpointAuthority = async (
  prisma: PrismaClient,
  input: CommsAgentEndpointAuthorityInput,
  deps: CommsSourceAuthorityDeps = {},
): Promise<(tx: Prisma.TransactionClient) => Promise<boolean>> => {
  const [endpoint, role] = await Promise.all([
    prisma.commsEndpoint.findUnique({ where: { id: input.endpointId }, select: {
      organizationId: true, teamId: true, provider: true, status: true, ownerUserId: true,
    } }),
    findAgentChannelRole(prisma, input),
  ])
  // An owner-only channel (iMessage on a Mac) is never an agent's.
  if (!endpoint || !role || endpoint.organizationId !== input.organizationId || endpoint.teamId !== input.teamId
    || Boolean(endpoint.ownerUserId) || endpoint.status === 'disconnected' || !await commsEndpointAuthorityBindingAllowed(prisma, input)) return deny

  const grantorUserId = role.grantorUserId
  const emailAuthority = endpoint.provider === 'email'
    ? await prepareCommsMailboxAgentAuthority(prisma, input, deps) : null
  const source = endpoint.provider !== 'email'
    ? await prepareCommsSourceAuthority(prisma, { organizationId: input.organizationId,
      teamId: input.teamId, userId: grantorUserId }, role.authorizationOrigin, deps) : null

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
      || currentRole.grantorUserId !== grantorUserId || currentRole.mode !== role.mode
      || currentRole.questionRevision !== role.questionRevision || currentRole.accessId !== role.accessId || !agent
      || agent.organizationId !== input.organizationId || agent.teamId !== input.teamId
      || agent.visibility !== 'team' || agent.agentKind !== 'shared' || agent.systemManaged
      || agent.deletedAt || agent.executionMode === 'external_mcp') return false

    if (!await commsEndpointAuthorityBindingAllowed(tx, input)) return false
    if (currentEndpoint.provider === 'email') return await emailAuthority?.(tx) === 'allowed'
    let current
    try { current = await source!(tx, currentRole.authorizationOrigin) } catch (error) {
      if (error instanceof CommsSourceAuthorityError && error.status === 'denied') return false
      throw error
    }
    const resolveSms: typeof resolveLiveEntitlementDecision = async (_client, principal) =>
      principal.organizationId === input.organizationId && principal.userId === grantorUserId
        ? current.decision : { status: 'denied' }
    if (currentEndpoint.provider === 'sms') return smsAgentGrantAuthorized(tx, {
      endpointId: input.endpointId, organizationId: input.organizationId,
      grantedByUserId: grantorUserId,
    }, resolveSms)
    if (current.decision.entitlements.kind === 'uoa') {
      const grant = await tx.commsEndpointGrant.findUnique({ where: { endpointId_userId: {
        endpointId: input.endpointId, userId: grantorUserId } }, select: { role: true } })
      return grant?.role === 'manager' && current.decision.entitlements.teamIds.includes(input.teamId)
    }
    return commsAgentRoleAuthorized(tx, {
      endpointId: input.endpointId, organizationId: input.organizationId,
      grantedByUserId: grantorUserId,
    })
  }
}
