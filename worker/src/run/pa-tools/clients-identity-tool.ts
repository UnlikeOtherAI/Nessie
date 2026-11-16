import { assertProjectWriteDestination } from './ticket-context.js'
import { assertTeamWriteDestination } from './team-write-destination.js'
import { createHash } from 'node:crypto'

import {
  CommsContactAgentOperationSchema, CommsContactAssignInputSchema,
  CommsCrmSuggestionDecisionInputSchema,
  ClientCalendarDateSchema, TaskRecordSchema, type CommsContactAgentRequest,
} from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { clientsReadRefusal } from '../execute/clients-agent-access.js'
import { consumeCrmWriteDisclosure } from '../execute/crm-write-disclosure.js'
import { clientsReadPerson, readClientsAsPerson } from './clients-carried-person.js'

const Lookup = z.object({ identityId: z.string().uuid().optional(),
  query: z.string().trim().min(1).max(200).optional() }).strict()
const Search = z.object({ kind: z.enum(['person', 'business', 'location']),
  query: z.string().trim().min(1).max(200) }).strict()
const Assign = CommsContactAssignInputSchema.omit({ requestId: true }).extend({
  contactId: z.string().uuid(), identityId: z.string().uuid(),
}).strict()
const AffiliationPair = z.object({ provider: z.enum(['deepcrm', 'hubspot']),
  personId: z.string().min(1).max(200), businessId: z.string().min(1).max(200),
  locationId: z.string().min(1).max(200).optional() }).strict()
const AffiliationCreate = AffiliationPair.extend({ authorityVersion: z.string().min(1),
  schemaVersion: z.string().min(1), title: z.string().trim().min(1).max(200).optional(),
  role: z.string().trim().min(1).max(200).optional(),
  startDate: ClientCalendarDateSchema.optional(), endDate: ClientCalendarDateSchema.optional() }).strict()
const AffiliationConfirm = z.object({ provider: z.enum(['deepcrm', 'hubspot']),
  continuation: z.string().min(1).max(100_000) }).strict()
const SuggestionList = z.object({ conversationId: z.string().uuid() }).strict()
const SuggestionDecision = z.object({ suggestionId: z.string().uuid(),
  decision: CommsCrmSuggestionDecisionInputSchema }).strict()
const SuggestionConfirm = z.object({ suggestionId: z.string().uuid(),
  continuation: z.string().min(1).max(100_000) }).strict()

const requestIdFor = (runId: string, toolCallId: string): string => {
  const bytes = createHash('sha256').update('nessie:clients_identity_assign:v1\0')
    .update(`${runId}:${toolCallId}`).digest()
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const operation = (toolName: string, args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext) => {
  switch (toolName) {
    case 'clients_tasks': {
      const action = args['action']
      if (action === 'search') return CommsContactAgentOperationSchema.parse({ operation: 'client_task_search',
        search: { query: args['query'], kind: args['kind'] ?? 'business',
          ...(args['cursor'] ? { cursor: args['cursor'] } : {}),
          ...(args['objectId'] ? { objectId: args['objectId'] } : {}) } })
      if (action === 'read') return CommsContactAgentOperationSchema.parse({ operation: 'client_task_read',
        taskId: args['taskId'] })
      if (action === 'people') return CommsContactAgentOperationSchema.parse({ operation: 'client_task_people' })
      if (action === 'list') return CommsContactAgentOperationSchema.parse({ operation: 'client_tasks_list',
        query: { assignee: args['assignee'] ?? 'me', state: args['state'] ?? 'open',
          ...(args['provider'] ? { provider: args['provider'] } : {}),
          ...(args['objectId'] ? { objectId: args['objectId'] } : {}),
          ...(args['recordId'] ? { recordId: args['recordId'] } : {}),
          ...(args['cursor'] ? { cursor: args['cursor'] } : {}), ...(args['limit'] ? { limit: args['limit'] } : {}) } })
      if (action === 'create') {
        if (!context.toolCallId) throw new Error('This task has no durable tool call ID.')
        const task = Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'action'))
        return CommsContactAgentOperationSchema.parse({ operation: 'client_task_create', task,
          requestId: requestIdFor(context.run.id, context.toolCallId) })
      }
      const { taskId } = args
      const change = Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'action' && key !== 'taskId'))
      return CommsContactAgentOperationSchema.parse({ operation: 'client_task_change', taskId,
        change: { ...change, action } })
    }
    case 'clients_identity_lookup': return CommsContactAgentOperationSchema.parse({
      operation: 'identity_lookup', ...Lookup.parse(args),
    })
    case 'clients_identity_crm_search': return CommsContactAgentOperationSchema.parse({
      operation: 'crm_search', ...Search.parse(args),
    })
    case 'clients_identity_assign': {
      const parsed = Assign.parse(args)
      if (!context.toolCallId) throw new Error('This assignment has no durable tool call id; read again.')
      const assignment = { requestId: requestIdFor(context.run.id, context.toolCallId),
        expectedRevision: parsed.expectedRevision,
        expectedTarget: parsed.expectedTarget, target: parsed.target }
      return CommsContactAgentOperationSchema.parse({ operation: 'assign',
        contactId: parsed.contactId, identityId: parsed.identityId, assignment })
    }
    case 'clients_affiliation_prepare': return CommsContactAgentOperationSchema.parse({
      operation: 'affiliation_prepare', ...AffiliationPair.parse(args),
    })
    case 'clients_affiliation_create': return CommsContactAgentOperationSchema.parse({
      operation: 'affiliation_create', ...AffiliationCreate.parse(args),
    })
    case 'clients_affiliation_confirm': return CommsContactAgentOperationSchema.parse({
      operation: 'affiliation_confirm', ...AffiliationConfirm.parse(args),
    })
    case 'clients_crm_suggestions': return CommsContactAgentOperationSchema.parse({
      operation: 'suggestions_list', ...SuggestionList.parse(args),
    })
    case 'clients_crm_suggestion_decide': return CommsContactAgentOperationSchema.parse({
      operation: 'suggestion_decide', ...SuggestionDecision.parse(args),
    })
    case 'clients_crm_suggestion_confirm': return CommsContactAgentOperationSchema.parse({
      operation: 'suggestion_confirm', ...SuggestionConfirm.parse(args),
    })
    default: throw new Error('Unknown Clients identity operation.')
  }
}

/**
 * The run as the destination check sees it. With an exact-request permit
 * (`authorizeCrmWriteDisclosure`: the live person asking wrote every private
 * source and asked for exactly this call), the permit is consumed here, once,
 * against this exact call, and the private conversations' own scopes no
 * longer count; every other scope still does, and the destination is still
 * checked. A permit that does not hold for this call refuses it.
 */
const withOwnWordsReleased = async (context: BuiltinToolRuntimeContext, toolName: string,
  args: Record<string, unknown>, teamId: string): Promise<BuiltinToolRuntimeContext> => {
  const sources = context.consumedSources
  const permit = context.crmWriteDisclosurePermit
  if (!permit || !sources) return context
  if (!await consumeCrmWriteDisclosure(permit, {
    actorContext: context.actorContext, agentId: context.agentId, runId: context.run.id,
    threadId: context.run.threadId, messageId: context.run.messageId ?? '', channelId: context.channel.id,
    organizationId: context.channel.organizationId, teamId, toolCallId: context.toolCallId ?? '',
    toolName, args, sources,
  })) throw new Error('The exact request for this next step expired or changed. Nothing was changed.')
  const released = new Set(sources.privateConversationSources().map((source) => source.sourceChannelId))
  return { ...context, consumedSources: { ...sources,
    list: () => sources.list().filter((scope) => scope.scopeType !== 'channel' || !released.has(scope.scopeId)) } }
}

export const runClientsIdentityTool = async (toolName: string,
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>): Promise<{ outputPreview: string }> => {
  const selectedTeamId = context.actorContext.tenant.teamId
  const teamId = context.channel.owningTeamId ?? selectedTeamId
  if (!context.run.interactive || !selectedTeamId || !teamId || selectedTeamId !== teamId
    || context.actorContext.actionContext.purpose === 'clients.reply') {
    throw new Error('A person must request this identity change in the selected Clients team.')
  }
  if (!context.clientsIdentityOperation) throw new Error('Clients identity tools are unavailable on this server.')
  const action = operation(toolName, args, context)
  if (toolName === 'clients_tasks' && ['create', 'reschedule', 'complete', 'cancel'].includes(String(args['action']))
    && (context.consumedSources?.list().length ?? 0) > 0) {
    // Only the exact-request permit releases private conversation, and only that, for this one call.
    const checked = await withOwnWordsReleased(context, toolName, args, teamId)
    const destination = action.operation === 'client_task_create' ? context.channel.projectId
      : action.operation === 'client_task_change' ? TaskRecordSchema.parse((await context.clientsIdentityOperation({
          agentId: context.agentId, runId: context.run.id, actorContext: context.actorContext,
          action: { operation: 'client_task_read', taskId: action.taskId },
        }) as { task: unknown }).task).projectId : null
    const scope = { organizationId: context.actorContext.tenant.organizationId, teamId }
    if (destination) await assertProjectWriteDestination(checked, { ...scope, projectId: destination })
    else assertTeamWriteDestination(checked, scope,
      'This task is shared with the selected team. Restricted conversation or research content cannot be copied into it.')
  }
  const request: CommsContactAgentRequest = {
    agentId: context.agentId, runId: context.run.id, actorContext: context.actorContext, action,
  }
  const result = await context.clientsIdentityOperation(request)
  context.consumedSources?.add({ scopeType: 'team', scopeId: teamId })
  return { outputPreview: JSON.stringify(result) }
}

const TASK_READ_ACTIONS: readonly unknown[] = ['search', 'list', 'read', 'people']

/**
 * `clients_tasks_read`: the read actions of `clients_tasks`, through the same
 * operation, for the live person or the person a scheduled run carries. The
 * API verifies that person again on every call.
 *
 * What it returns is what that person may read — next steps and the client
 * records they name, both decided per person — so the result stamps
 * `user:<person>` as `clients_crm_read` does, attended or scheduled: a reply
 * built from it stays restricted in a room with other readers.
 */
export const runClientsTasksReadTool = async (context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>): Promise<{ outputPreview: string }> => {
  const confined = clientsReadRefusal(context.actorContext)
  if (confined) throw new Error(confined)
  if (!TASK_READ_ACTIONS.includes(args['action'])) {
    throw new Error('clients_tasks_read only reads next steps. Change one with clients_tasks.')
  }
  const person = clientsReadPerson(context)
  const teamId = context.actorContext.tenant.teamId!
  const result = await readClientsAsPerson(context, { agentId: context.agentId, runId: context.run.id,
    actorContext: context.actorContext, action: operation('clients_tasks', args, context) })
  context.consumedSources?.add({ scopeType: 'team', scopeId: teamId })
  context.consumedSources?.add({ scopeType: 'user', scopeId: person })
  return { outputPreview: JSON.stringify(result) }
}
