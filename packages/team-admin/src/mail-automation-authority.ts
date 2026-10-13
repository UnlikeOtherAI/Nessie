import type { PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { agentHoldsExplicitBuiltin, GMAIL_SEARCH_TOOL_ID, MAILBOX_READ_TOOL_ID,
  MAILBOX_SEARCH_TOOL_ID } from '@nessie/runtime'
import { capabilityIsGranted } from '@nessie/schemas'
import { listReachableMailboxes } from './mailbox-connection-access.js'
import { findChannelResponder } from './comms-channel-responder.js'
import { commsMailboxAgentAuthority } from './comms-mailbox-agent-authority.js'
import { mailboxPersonalAssistantWhere } from './mailbox-agent-access.js'

/** Routing consumes existing resource/tool permission. It never writes a grant. */
export const mailAutomationAgentAuthorized = async (
  prisma: PrismaClient,
  input: { accountId: string; source: 'mailbox' | 'provider'; organizationId: string;
    teamId: string; ownerUserId: string; agentId: string },
): Promise<boolean> => {
  const agent = await prisma.agent.findFirst({ where: {
    AND: [{ id: input.agentId, organizationId: input.organizationId, deletedAt: null }, { OR: [
      buildVisibleAgentWhere({ organizationId: input.organizationId, teamId: input.teamId, userId: input.ownerUserId }),
      mailboxPersonalAssistantWhere(input.ownerUserId),
    ] }],
  }, select: { agentKind: true, visibility: true, ownerUserId: true, toolPolicy: true, systemSlug: true } })
  if (!agent || agent.systemSlug || (agent.agentKind !== 'personal_assistant' && agent.visibility === 'private' && agent.ownerUserId !== input.ownerUserId)) return false
  if (input.source === 'provider') {
    if (agent.agentKind !== 'personal_assistant') return false
    const native = await prisma.commsConnection.findFirst({ where: {
      id: input.accountId, organizationId: input.organizationId, teamId: input.teamId,
      ownerUserId: input.ownerUserId, provider: 'google', status: 'active',
    }, select: { grantedScopes: true, disabledCapabilities: true } })
    return Boolean(native && capabilityIsGranted('gmail.read', Array.isArray(native.grantedScopes)
      ? native.grantedScopes.filter((value): value is string => typeof value === 'string') : [])
      && !(Array.isArray(native.disabledCapabilities) && native.disabledCapabilities.includes('gmail.read'))
      && agentHoldsExplicitBuiltin(agent, GMAIL_SEARCH_TOOL_ID))
  }
  const endpoint = await prisma.commsEndpoint.findFirst({ where: {
    mailboxConnectionId: input.accountId, organizationId: input.organizationId, teamId: input.teamId,
    provider: 'email', status: { not: 'disconnected' },
  }, select: { id: true } })
  if (endpoint) {
    const responder = await findChannelResponder(prisma, endpoint.id)
    if (responder?.agentId !== input.agentId) return false
    const authority = await commsMailboxAgentAuthority(prisma, { endpointId: endpoint.id, agentId: input.agentId })
    if (authority === 'unavailable') throw new Error('Mail routing authority unavailable')
    return authority === 'allowed'
  }
  if (!agentHoldsExplicitBuiltin(agent, MAILBOX_READ_TOOL_ID)
    && !agentHoldsExplicitBuiltin(agent, MAILBOX_SEARCH_TOOL_ID)) return false
  const reachable = await listReachableMailboxes(prisma, { organizationId: input.organizationId,
    agentId: input.agentId, effectiveUserId: input.ownerUserId })
  return reachable.some((row) => row.connection.id === input.accountId
    && (row.connection.ownerUserId === input.ownerUserId || row.connection.teamId === input.teamId))
}
