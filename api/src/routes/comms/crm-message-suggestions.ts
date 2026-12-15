import {
  CommsCrmSuggestionConfirmInputSchema,
  CommsCrmSuggestionDecisionInputSchema,
  CommsCrmSuggestionReconcileInputSchema,
  CommsCrmSuggestionRetryInputSchema,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { confirmCrmMessageSuggestion, CrmSuggestionDecisionError,
  decideCrmMessageSuggestion, reconcileCrmMessageSuggestion } from '../../services/comms/crm-message-suggestion-decisions.js'
import { createCrmMessageSuggestionDeps, readCrmMessageSuggestions } from '../../services/comms/crm-message-suggestion-service.js'
import { CrmRecordError } from '../../services/comms/crm-records/provider.js'
import { sendCustomerProviderError } from './customer-read.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'

const ConversationParams = z.object({ id: z.string().uuid() }).strict()
const SuggestionParams = z.object({ id: z.string().uuid() }).strict()

export const registerCommsCrmMessageSuggestionRoutes = (
  app: FastifyInstance, deps: RouteDeps, service = createCrmMessageSuggestionDeps(deps, app.log),
): void => {
  const actorFor = (request: FastifyRequest, reply: FastifyReply, mutation: boolean) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)
      || (mutation && !requireMailMutationRequest(request, reply, deps))) return null
    return actor
  }
  const handleError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof CrmSuggestionDecisionError) {
      return sendApiError(reply, error.status, error.code, error.message)
    }
    if (error instanceof CrmRecordError) {
      return sendApiError(reply, error.status, error.code, error.code)
    }
    if (sendCustomerProviderError(reply, error)) return reply
    throw error
  }
  app.get('/api/v1/comms/conversations/:id/crm-suggestions', async (request, reply) => {
    const actor = actorFor(request, reply, false)
    const params = parseInput(ConversationParams, request.params, reply, 'params')
    if (!actor || !params) return reply
    try {
      return createApiResponse(await readCrmMessageSuggestions(service, actor, params.id))
    } catch (error) { return handleError(reply, error) }
  })
  app.post('/api/v1/comms/conversations/:id/crm-suggestions/retry', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(ConversationParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionRetryInputSchema, request.body ?? {}, reply)
    if (!actor || !params || !body) return reply
    try {
      return createApiResponse(await readCrmMessageSuggestions(service, actor, params.id, body))
    } catch (error) { return handleError(reply, error) }
  })

  app.post('/api/v1/comms/crm-suggestions/:id/decision', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionDecisionInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    try {
      return createApiResponse(await decideCrmMessageSuggestion(service,
        actor, params.id, body))
    } catch (error) { return handleError(reply, error) }
  })

  app.post('/api/v1/comms/crm-suggestions/:id/confirm', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionConfirmInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    try {
      return createApiResponse(await confirmCrmMessageSuggestion(service,
        actor, params.id, body.continuation))
    } catch (error) { return handleError(reply, error) }
  })

  app.post('/api/v1/comms/crm-suggestions/:id/reconcile', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionReconcileInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    try {
      return createApiResponse(await reconcileCrmMessageSuggestion(service, actor, params.id, body.recordId))
    } catch (error) { return handleError(reply, error) }
  })
}
