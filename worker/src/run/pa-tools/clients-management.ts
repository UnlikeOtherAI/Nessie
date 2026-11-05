import { ClientsManagementOperationSchema, clientsOutreachActionWrites,
  type CommsContactAgentRequest } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { assertTeamWriteDestination } from './team-write-destination.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { consumeCrmWriteDisclosure } from '../execute/crm-write-disclosure.js'

/** Model arguments never contain the actor, team or internal transport proof. */
export const runClientsManagementTool = async (toolName: string, context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>): Promise<{ outputPreview: string }> => {
  const teamId = resolveRunTeamId(context)
  if (!context.run.interactive || !resolveEffectiveUserId(context) || !teamId
    || context.actorContext.tenant.teamId !== teamId
    || context.actorContext.actionContext.purpose === 'clients.reply') {
    throw new Error('A live person must request this work in the selected team.')
  }
  if (!context.clientsIdentityOperation) throw new Error('Clients management is unavailable on this server.')
  const action = ClientsManagementOperationSchema.parse({ operation: 'client_management',
    management: { tool: toolName, input: args } })
  const { management } = action
  const teamWrite = management.tool === 'clients_crm_profile_write'
    || management.tool === 'clients_crm_schema_write' || management.tool === 'clients_crm_record_write'
    || ((management.tool === 'clients_outreach_manage' || management.tool === 'clients_template_manage')
      && clientsOutreachActionWrites(management.input.action))
  if (context.crmWriteDisclosurePermit) {
    const consumed = context.consumedSources && await consumeCrmWriteDisclosure(context.crmWriteDisclosurePermit, {
      actorContext: context.actorContext, agentId: context.agentId, runId: context.run.id,
      threadId: context.run.threadId, messageId: context.run.messageId ?? '', channelId: context.channel.id,
      organizationId: context.channel.organizationId, teamId, toolCallId: context.toolCallId ?? '',
      toolName, args, sources: context.consumedSources,
    })
    if (!consumed) throw new Error('The exact Clients write authorization expired or changed. Read its target again.')
  } else if (teamWrite) {
    assertTeamWriteDestination(context, { organizationId: context.channel.organizationId, teamId },
      'These changes are shared with the team. Restricted source content cannot be copied here.')
  }
  const request: CommsContactAgentRequest = { agentId: context.agentId, runId: context.run.id,
    actorContext: context.actorContext, action, ...(context.toolCallId ? { toolCallId: context.toolCallId } : {}) }
  const result = await context.clientsIdentityOperation(request)
  // Canonical DTOs do not prove all returned material is team-common (native visibility and private setup apply).
  context.consumedSources?.add({ scopeType: 'user', scopeId: resolveEffectiveUserId(context)! })
  return { outputPreview: JSON.stringify(result) }
}
