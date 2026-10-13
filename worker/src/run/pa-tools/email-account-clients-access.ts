import { isAdminRole } from '@nessie/schemas'
import {
  authorizeCommsEndpointReader, findAgentChannelRole, listCommsEndpointAgentCandidates,
  listCommsEndpointAgents, setCommsEndpointAgentAccess,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'

/** Only the existing Helps when asked role; responder decisions stay on the canonical Clients surface. */
export const runEmailAccountClientsAccessTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const member = await resolveLiveActingMember(context)
  const accountId = String(args.accountId)
  if (!isAdminRole(member.role)) throw new Error('Only an account manager can configure Clients helper access.')
  const mailbox = await context.prisma.mailboxConnection.findFirst({ where: {
    id: accountId, organizationId: member.organizationId, teamId: member.teamId, ownerUserId: null,
  }, select: { id: true } })
  if (!mailbox) throw new Error('That shared email account is not available in this team.')
  const endpoint = await context.prisma.commsEndpoint.findFirst({ where: {
    mailboxConnectionId: accountId, organizationId: member.organizationId, teamId: member.teamId, provider: 'email',
  }, select: { id: true, status: true } })
  if (!endpoint) {
    if (args.allowed !== undefined) throw new Error('This mailbox is not enrolled in Clients. No helper access was changed.')
    return { toolName: 'email_account_clients_access', inputSummary: `accountId=${accountId}`,
      outputPreview: JSON.stringify({ enrolled: false, accountId }) }
  }
  if (await authorizeCommsEndpointReader(context.prisma, endpoint.id, member.userId) !== 'allowed') {
    throw new Error('That Clients channel is not available to manage in this team.')
  }
  if (args.allowed !== undefined) {
    const agentId = String(args.agentId)
    const current = await findAgentChannelRole(context.prisma, { endpointId: endpoint.id, agentId })
    if (current && current.mode !== 'on_request') {
      throw new Error('This agent is the responder. Review responder changes in Clients; helper access cannot change it.')
    }
    const candidates = await listCommsEndpointAgentCandidates(context.prisma, {
      organizationId: member.organizationId, endpointId: endpoint.id,
      teamId: member.teamId, viewerUserId: member.userId,
    })
    if (!current && !candidates.agents.some((agent) => agent.agentId === agentId)) {
      throw new Error('Choose an eligible shared agent from this Clients channel’s candidates.')
    }
    await setCommsEndpointAgentAccess(context.prisma, { organizationId: member.organizationId,
      endpointId: endpoint.id, agentId, actorUserId: member.userId, mode: args.allowed ? 'on_request' : null,
      authorize: async (tx, locked) => {
        if (locked.teamId !== member.teamId) return false
        const role = await findAgentChannelRole(tx, { endpointId: endpoint.id, agentId })
        return (!role || role.mode === 'on_request')
          && await authorizeCommsEndpointReader(tx as unknown as typeof context.prisma,
            endpoint.id, member.userId) === 'allowed'
      },
    })
  }
  const [access, candidates] = await Promise.all([
    listCommsEndpointAgents(context.prisma, { organizationId: member.organizationId, endpointId: endpoint.id }),
    listCommsEndpointAgentCandidates(context.prisma, { organizationId: member.organizationId, endpointId: endpoint.id,
      teamId: member.teamId, viewerUserId: member.userId }),
  ])
  return { toolName: 'email_account_clients_access', inputSummary: `accountId=${accountId}`,
    outputPreview: JSON.stringify({ enrolled: true, accountId, endpointId: endpoint.id, status: endpoint.status,
      settingsUrl: `/comms/accounts/${endpoint.id}`, agents: access.agents, candidates: candidates.agents,
      requiredTools: ['clients_list', 'clients_read', 'clients_reply'], replyTool: 'clients_reply',
      helperRepliesRequireHumanApproval: true }) }
}
