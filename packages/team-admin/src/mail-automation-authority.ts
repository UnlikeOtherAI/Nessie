import type { PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { agentHoldsExplicitBuiltin, GMAIL_SEARCH_TOOL_ID, MAILBOX_READ_TOOL_ID,
  MAILBOX_SEARCH_TOOL_ID } from '@nessie/runtime'
import { capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { listReachableMailboxes } from './mailbox-connection-access.js'
import { hasGmailMailboxAgentAccess, mailboxPersonalAssistantWhere } from './mailbox-agent-access.js'

/** Routing consumes existing resource/tool permission. It never writes a grant. */
export const mailAutomationAgentAuthorized = async (
  prisma: PrismaClient,
  input: { accountId: string; source: 'mailbox' | 'provider'; organizationId: string;
    teamId: string; ownerUserId: string; agentId: string; uoaMembershipVerified?: boolean },
): Promise<boolean> => {
  const agent = await prisma.agent.findFirst({ where: {
    AND: [{ id: input.agentId, organizationId: input.organizationId, deletedAt: null }, { OR: [
      buildVisibleAgentWhere({ organizationId: input.organizationId, teamId: input.teamId, userId: input.ownerUserId,
        uoaMembershipVerified: input.uoaMembershipVerified }),
      mailboxPersonalAssistantWhere(input.ownerUserId),
    ] }],
  }, select: { agentKind: true, visibility: true, ownerUserId: true, toolPolicy: true, systemSlug: true } })
  if (!agent || agent.systemSlug || (agent.agentKind !== 'personal_assistant'
    && agent.visibility === 'private' && agent.ownerUserId !== input.ownerUserId)) return false
  if (input.source === 'provider') {
    if (agent.agentKind !== 'personal_assistant') return false
    const [native, hasAccess] = await Promise.all([
      prisma.commsConnection.findFirst({ where: {
        id: input.accountId, organizationId: input.organizationId, teamId: input.teamId,
        ownerUserId: input.ownerUserId, provider: 'google', status: 'active',
      }, select: { grantedScopes: true, disabledCapabilities: true } }),
      hasGmailMailboxAgentAccess(prisma, {
        connectionId: input.accountId,
        agentId: input.agentId,
        ownerUserId: input.ownerUserId,
      }),
    ])
    return Boolean(native && hasAccess && capabilityIsGranted('gmail.read', Array.isArray(native.grantedScopes)
      ? native.grantedScopes.filter((value): value is string => typeof value === 'string') : [])
      && !(Array.isArray(native.disabledCapabilities) && native.disabledCapabilities.includes('gmail.read'))
      && agentHoldsExplicitBuiltin(agent, GMAIL_SEARCH_TOOL_ID))
  }
  if (!agentHoldsExplicitBuiltin(agent, MAILBOX_READ_TOOL_ID)
    && !agentHoldsExplicitBuiltin(agent, MAILBOX_SEARCH_TOOL_ID)) return false
  const reachable = await listReachableMailboxes(prisma, { organizationId: input.organizationId,
    agentId: input.agentId, effectiveUserId: input.ownerUserId, teamId: input.teamId })
  return reachable.some((row) => row.connection.id === input.accountId
    && (row.connection.ownerUserId === input.ownerUserId || row.connection.teamId === input.teamId))
}
