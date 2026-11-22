import {
  CommsCrmSuggestionConfirmInputSchema, CommsCrmSuggestionDecisionInputSchema,
  CommsCrmSuggestionReconcileInputSchema, CommsCrmSuggestionRetryInputSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import {
  confirmCrmMessageSuggestion, decideCrmMessageSuggestion, reconcileCrmMessageSuggestion,
} from '../../services/comms/crm-message-suggestion-decisions.js'
import { readCrmMessageSuggestions } from '../../services/comms/crm-message-suggestion-service.js'
import { CLIENTS_UNAVAILABLE, clientsCall, type McpClientsRuntime } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const Conversation = z.object({ conversationId: z.string().uuid() })
const Suggestion = z.object({ suggestionId: z.string().uuid().describe('An id from nessie_clients_crm_suggestion_list.') })

type SuggestionService = NonNullable<McpClientsRuntime['crmSuggestions']>
const suggestionTool = (
  definition: Omit<McpToolDefinition, 'run'>,
  run: (service: SuggestionService, actor: McpToolContext['actorContext'], input: Record<string, unknown>) => Promise<unknown>,
): McpToolDefinition => ({
  ...definition,
  openWorld: true,
  run: async (context, input) => {
    requireScope(context.scopes, definition.effect === 'read' ? 'clients_read' : 'clients_write')
    const service = context.clients?.crmSuggestions
    if (!service) return CLIENTS_UNAVAILABLE
    return clientsCall(() => run(service, context.actorContext, input))
  },
})

export const clientsCrmSuggestionTools = (): McpToolDefinition[] => [
  suggestionTool({
    name: 'nessie_clients_crm_suggestion_list', title: 'List message CRM suggestions', effect: 'read',
    inputSchema: Conversation.shape,
    description: 'List the CRM suggestion cards in a conversation, including available actions and review status.',
  }, (service, actor, input) =>
    readCrmMessageSuggestions(service, actor, Conversation.parse(input).conversationId)),
  suggestionTool({
    name: 'nessie_clients_crm_suggestion_retry', title: 'Retry message CRM review', effect: 'write',
    inputSchema: { ...Conversation.shape, ...CommsCrmSuggestionRetryInputSchema.shape },
    description: 'Retry CRM review for a conversation or one of its messages and return the current cards.',
  }, (service, actor, input) =>
    readCrmMessageSuggestions(service, actor, input.conversationId as string,
      CommsCrmSuggestionRetryInputSchema.parse({ messageId: input.messageId }))),
  suggestionTool({
    name: 'nessie_clients_crm_suggestion_decide', title: 'Add or cancel a message CRM suggestion', effect: 'write',
    inputSchema: { ...Suggestion.shape, ...CommsCrmSuggestionDecisionInputSchema.shape, action: z.enum(['create', 'cancel']) },
    description: 'Add or cancel a card from nessie_clients_crm_suggestion_list. For a contact detail that needs a target, '
      + 'choose a person or business with nessie_clients_crm_record_list. If the CRM asks for confirmation, '
      + 'show the request to the person before calling nessie_clients_crm_suggestion_confirm.',
  }, (service, actor, { suggestionId, ...body }) => decideCrmMessageSuggestion(service, actor,
    suggestionId as string, CommsCrmSuggestionDecisionInputSchema.parse(body), actor.actionContext.requestId)),
  suggestionTool({
    name: 'nessie_clients_crm_suggestion_confirm', title: 'Confirm a message CRM suggestion', effect: 'write',
    inputSchema: { ...Suggestion.shape, ...CommsCrmSuggestionConfirmInputSchema.shape },
    description: 'After the person confirms, use the continuation from nessie_clients_crm_suggestion_decide '
      + 'in a separate request to confirm that exact change.',
  }, (service, actor, { suggestionId, ...body }) => confirmCrmMessageSuggestion(service, actor,
    suggestionId as string, CommsCrmSuggestionConfirmInputSchema.parse(body).continuation,
    actor.actionContext.requestId)),
  suggestionTool({
    name: 'nessie_clients_crm_suggestion_reconcile', title: 'Reconcile a message CRM suggestion', effect: 'write',
    inputSchema: { ...Suggestion.shape, ...CommsCrmSuggestionReconcileInputSchema.shape },
    description: 'Resolve an uncertain CRM write by matching its card to the CRM record it created. '
      + 'Find the record with nessie_clients_crm_record_list.',
  }, (service, actor, { suggestionId, ...body }) => reconcileCrmMessageSuggestion(service, actor,
    suggestionId as string, CommsCrmSuggestionReconcileInputSchema.parse(body).recordId)),
]
