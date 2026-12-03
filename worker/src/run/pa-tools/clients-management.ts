import { CLIENTS_CRM_READ_TOOL_ID, CLIENTS_WORKSPACE_CHANGE_TOOL_ID, clientsOutreachActionWrites, CrmDirectorySchema,
  presentCrmCatalog, presentCrmDirectory,
  presentCrmObject, presentCrmRecordDetail, presentCrmProfileProposal,
  type CommsContactAgentRequest } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { assertTeamWriteDestination } from './team-write-destination.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { consumeCrmWriteDisclosure } from '../execute/crm-write-disclosure.js'
import { canonicalClientsManagement } from '../execute/clients-write-target.js'
import { clientsReadRefusal } from '../execute/clients-agent-access.js'
import { clientsReadPerson, readClientsAsPerson } from './clients-carried-person.js'
import { postReferenceList } from './reference-list.js'

/** Model arguments never contain the actor, team or internal transport proof. */
export const runClientsManagementTool = async (toolName: string, context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>): Promise<{ outputPreview: string }> => {
  const teamId = resolveRunTeamId(context)
  // A record read is the one action a run may take as the person it carries; the API re-verifies them per call.
  const carriedRead = toolName === CLIENTS_CRM_READ_TOOL_ID
  if (carriedRead) {
    const confined = clientsReadRefusal(context.actorContext)
    if (confined) throw new Error(confined)
    clientsReadPerson(context)
  } else if (!context.run.interactive || !resolveEffectiveUserId(context) || !teamId
    || context.actorContext.tenant.teamId !== teamId
    || context.actorContext.actionContext.purpose === 'clients.reply') {
    throw new Error('A live person must request this work in the selected team.')
  }
  if (!context.clientsIdentityOperation) throw new Error('Clients management is unavailable on this server.')
  const management = canonicalClientsManagement(toolName, args)
  const workspaceWrite = management.tool === CLIENTS_WORKSPACE_CHANGE_TOOL_ID
  const teamWrite = workspaceWrite || management.tool === 'clients_crm_profile_write'
    || management.tool === 'clients_crm_schema_write' || management.tool === 'clients_crm_record_write'
    || ((management.tool === 'clients_outreach_manage' || management.tool === 'clients_template_manage')
      && clientsOutreachActionWrites(management.input.action))
    // A name is words the run chose, saved where a team reads them.
    || (management.tool === 'clients_email_account_manage' && management.input.action === 'account_update')
  if (context.crmWriteDisclosurePermit) {
    const consumed = context.consumedSources && await consumeCrmWriteDisclosure(context.crmWriteDisclosurePermit, {
      actorContext: context.actorContext, agentId: context.agentId, runId: context.run.id,
      threadId: context.run.threadId, messageId: context.run.messageId ?? '', channelId: context.channel.id,
      organizationId: context.channel.organizationId, teamId, toolCallId: context.toolCallId ?? '',
      toolName, args, sources: context.consumedSources,
    })
    if (!consumed) throw new Error('The exact Clients write authorization expired or changed. Read its target again.')
  } else if (teamWrite) {
    if (workspaceWrite && context.consumedSources?.privateConversationSources().length) {
      throw new Error('This Clients change needs authorization from the original author of the private content.')
    }
    assertTeamWriteDestination(context, { organizationId: context.channel.organizationId, teamId },
      'These changes are shared with the team. Restricted source content cannot be copied here.')
  }
  const request: CommsContactAgentRequest = { agentId: context.agentId, runId: context.run.id,
    actorContext: context.actorContext, action: { operation: 'client_management', management },
    ...(context.toolCallId ? { toolCallId: context.toolCallId } : {}) }
  const result = carriedRead ? await readClientsAsPerson(context, request)
    : await context.clientsIdentityOperation(request)
  // Canonical DTOs do not prove all returned material is team-common (native visibility and private setup apply).
  context.consumedSources?.add({ scopeType: 'user', scopeId: resolveEffectiveUserId(context)! })
  let presented = result
  if (management.tool === 'clients_crm_read') {
    if (management.input.action === 'list' && management.input.present) {
      const kind = management.input.object.kind
      const records = CrmDirectorySchema.parse(result).records.slice(0, 20).map(row => ({
        kind, teamId: row.teamId, authorityId: row.authorityId,
          authorityVersion: row.authorityVersion, provider: row.provider,
        objectId: row.objectId, recordId: row.id,
      }))
      if (records.length) {
        const posted = await postReferenceList(context, { kind: 'crm', records })
        return { outputPreview: JSON.stringify({ directory: presentCrmDirectory(result), posted }) }
      }
    }
    const { action } = management.input
    presented = action === 'catalog' ? presentCrmCatalog(result) : action === 'schema' ? presentCrmObject(result)
      : action === 'get' ? presentCrmRecordDetail(result) : presentCrmDirectory(result)
  } else if (management.tool === 'clients_crm_profile_read') {
    if (management.input.action === 'catalog') presented = presentCrmCatalog(result)
    else if (management.input.action === 'review') presented = presentCrmProfileProposal(result)
  }
  return { outputPreview: JSON.stringify(presented) }
}
