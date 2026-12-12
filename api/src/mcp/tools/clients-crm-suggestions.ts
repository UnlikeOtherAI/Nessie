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
const suggestionIdSchema = z.string().uuid().describe('An id from nessie_clients_crm_suggestion_list.')
const SuggestionActAction = z.enum(['retry', 'create', 'cancel', 'confirm', 'reconcile'])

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
    name: 'nessie_clients_crm_suggestion_act', title: 'Act on a message CRM suggestion', effect: 'write',
    inputSchema: {
      action: SuggestionActAction,
      conversationId: z.string().uuid().optional(),
      messageId: CommsCrmSuggestionRetryInputSchema.shape.messageId,
      suggestionId: suggestionIdSchema.optional(),
      target: CommsCrmSuggestionDecisionInputSchema.shape.target,
      continuation: CommsCrmSuggestionConfirmInputSchema.shape.continuation.optional(),
      recordId: CommsCrmSuggestionReconcileInputSchema.shape.recordId.optional(),
    },
    description: 'Act on CRM suggestion cards (`action`: retry with `conversationId` + optional `messageId`; '
      + 'create or cancel with `suggestionId` + optional `target`; confirm with `suggestionId` + `continuation`; '
      + 'reconcile with `suggestionId` + `recordId`).',
  }, (service, actor, input) => {
    const action = SuggestionActAction.parse(input.action)
    if (action === 'retry') {
      return readCrmMessageSuggestions(service, actor, Conversation.parse({ conversationId: input.conversationId }).conversationId,
        CommsCrmSuggestionRetryInputSchema.parse({ messageId: input.messageId }))
    }
    const id = suggestionIdSchema.parse(input.suggestionId)
    if (action === 'create' || action === 'cancel') {
      return decideCrmMessageSuggestion(service, actor, id,
        CommsCrmSuggestionDecisionInputSchema.parse({ action, ...(input.target !== undefined ? { target: input.target } : {}) }),
        actor.actionContext.requestId)
    }
    if (action === 'confirm') {
      return confirmCrmMessageSuggestion(service, actor, id,
        CommsCrmSuggestionConfirmInputSchema.parse({ continuation: input.continuation }).continuation,
        actor.actionContext.requestId)
    }
    return reconcileCrmMessageSuggestion(service, actor, id,
      CommsCrmSuggestionReconcileInputSchema.parse({ recordId: input.recordId }).recordId)
  }),
]
