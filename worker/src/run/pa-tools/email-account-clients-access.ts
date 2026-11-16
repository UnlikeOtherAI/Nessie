import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision } from '@nessie/runtime'
import { EmailCommsAgentModeSchema, isAdminRole, mailAutomationTeamSettings, resolveMailAutomationAction } from '@nessie/schemas'
import { clientsWritersEnabled } from '@nessie/config'
import {
  assertCommsAgentModeWritable, authorizeCommsEndpointReader, findAgentChannelRole,
  listCommsEndpointAgentCandidates, listCommsEndpointAgents, setCommsEndpointAgentAccess,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'

/** One named-agent role control over the canonical Clients writer, preserving legacy helper semantics. */
export const runEmailAccountClientsAccessTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  if (args.mode === 'read') assertCommsAgentModeWritable('read')
  const member = await resolveLiveActingMember(context)
  const accountId = String(args.accountId)
  const legacyHelper = args.allowed !== undefined
  const changing = legacyHelper || args.mode !== undefined || args.questionChannelId !== undefined
  if (!isAdminRole(member.role)) throw new Error('Only an account manager can configure Clients agent roles.')
  const mailbox = await context.prisma.mailboxConnection.findFirst({ where: {
    id: accountId, organizationId: member.organizationId, teamId: member.teamId, ownerUserId: null,
  }, select: { id: true } })
  if (!mailbox) throw new Error('That shared email account is not available in this team.')
  const endpoint = await context.prisma.commsEndpoint.findFirst({ where: {
    mailboxConnectionId: accountId, organizationId: member.organizationId, teamId: member.teamId, provider: 'email',
  }, select: { id: true, status: true } })
  if (!endpoint) {
    if (changing) throw new Error('This mailbox is not enrolled in Clients. No agent role was changed.')
    return { toolName: 'email_account_clients_access', inputSummary: `accountId=${accountId}`,
      outputPreview: JSON.stringify({ enrolled: false, accountId }) }
  }
  const principal = { organizationId: member.organizationId, userId: member.userId,
    uoaIdentity: member.actorContext.actionContext.uoaIdentity }
  const preparedUoaRead = await prepareUoaEntitlementRead(context.prisma, principal)
  const readerAuthority: Parameters<typeof authorizeCommsEndpointReader>[3] = (readPrisma) =>
    resolveLiveEntitlementDecision(readPrisma, principal, { preparedUoaRead })
  const authorize = (client: typeof context.prisma) => authorizeCommsEndpointReader(client, endpoint.id,
    member.userId, readerAuthority)
  if (await authorize(context.prisma) !== 'allowed') {
    throw new Error('That Clients channel is not available to manage in this team.')
  }
  if (changing) {
    const agentId = String(args.agentId)
    const current = await findAgentChannelRole(context.prisma, { endpointId: endpoint.id, agentId })
    if (legacyHelper && current && current.mode !== 'on_request') {
      throw new Error('This agent is a responder. Use explicit mode with its exact agentId to change its role.')
    }
    const candidates = await listCommsEndpointAgentCandidates(context.prisma, {
      organizationId: member.organizationId, endpointId: endpoint.id,
      teamId: member.teamId, viewerUserId: member.userId,
    })
    if (!current && !candidates.agents.some((agent) => agent.agentId === agentId)) {
      throw new Error('Choose an eligible shared agent from this Clients channel’s candidates.')
    }
    const mode = legacyHelper ? args.allowed ? 'on_request' : null
      : args.mode !== undefined ? EmailCommsAgentModeSchema.nullable().parse(args.mode) : current?.mode
    if (mode === undefined) throw new Error('Add this agent to Clients before configuring its question channel.')
    await setCommsEndpointAgentAccess(context.prisma, { organizationId: member.organizationId,
      endpointId: endpoint.id, agentId, actorUserId: member.userId, sourceActor: member.actorContext,
      mode, readerAuthority,
      ...(args.questionChannelId !== undefined ? { questionChannelId: args.questionChannelId as string | null } : {}),
      authorize: async (tx, locked) => {
        if (locked.teamId !== member.teamId) return false
        const role = await findAgentChannelRole(tx, { endpointId: endpoint.id, agentId })
        return (!legacyHelper || !role || role.mode === 'on_request')
          && await authorize(tx as unknown as typeof context.prisma) === 'allowed'
      },
    })
  }
  const [access, candidates] = await Promise.all([
    listCommsEndpointAgents(context.prisma, { organizationId: member.organizationId, endpointId: endpoint.id,
      viewerUserId: member.userId }, { humanAuthority: context.humanAuthorityAdmission,
      assuranceResolver: context.uoaAssuranceResolver }),
    listCommsEndpointAgentCandidates(context.prisma, { organizationId: member.organizationId, endpointId: endpoint.id,
      teamId: member.teamId, viewerUserId: member.userId }),
  ])
  const currentMailbox = await context.prisma.mailboxConnection.findFirst({ where: {
    id: accountId, organizationId: member.organizationId, teamId: member.teamId, ownerUserId: null,
  }, select: { mailAutomationSettings: true } })
  if (!currentMailbox) throw new Error('That shared email account is no longer available in this team.')
  const routing = mailAutomationTeamSettings(currentMailbox.mailAutomationSettings, member.teamId)
  const incomingMailActions = { defaultAction: routing?.defaultAction ?? 'none',
    inboxFolderAction: routing?.folderActions['INBOX'] ?? 'inherit',
    inboxEffectiveAction: resolveMailAutomationAction(currentMailbox.mailAutomationSettings, member.teamId, ['INBOX']),
    settingsTool: 'email_account_actions_read', automaticRepliesUseClientsIncomingMail: true }
  const selectedAgent = access.agents.find((agent) => agent.agentId === args.agentId)
  return { toolName: 'email_account_clients_access', inputSummary: `accountId=${accountId}`,
    outputPreview: JSON.stringify({ enrolled: true, accountId, endpointId: endpoint.id, status: endpoint.status,
      settingsUrl: `/comms/accounts/${endpoint.id}`, agents: access.agents, candidates: candidates.agents,
      requiredTools: ['clients_list', 'clients_read', 'clients_reply'], replyTool: 'clients_reply',
      questionTool: 'clients_ask', questionToolRequiresConfiguredBoundChannel: true,
      questionToolDefaultEnabled: true,
      ...(selectedAgent ? { questionToolPolicy: selectedAgent.questionToolPolicy,
        questionToolSettingsUrl: `/admin/agents/${selectedAgent.agentId}?tab=access` } : {}),
      helperRepliesRequireHumanApproval: true, ordinaryEmailRepliesRequireHumanSend: true, incomingMailActions,
      questionAnswerRepliesRequireExactFreshWake: true, questionAnswerRepliesRequireHumanShare: true,
      questionAnswerRepliesSubjectToDisclosureChecks: true, questionAnswerRepliesSubjectToReplyLimits: true,
      allowedModes: clientsWritersEnabled() ? ['read', 'on_request', 'draft'] : ['on_request', 'draft'],
      ...(args.agentId ? { selectedAgent: selectedAgent ?? null } : {}) }) }
}
