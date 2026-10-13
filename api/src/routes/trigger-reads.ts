import type { FastifyInstance } from 'fastify'
import { AgentTriggerDeliveryRecordSchema, AgentTriggerRecordSchema, PaginationParamsSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listTriggerDeliveryHistory } from '../services/trigger-history.js'
import { createTriggerReader } from './trigger-readable.js'
import type { RouteDeps } from './types.js'

/** The owning history and bounded activity previews share the trigger's reader gate. */
export const registerTriggerReadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const readableTrigger = createTriggerReader(deps)
  app.get('/api/triggers/:triggerId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { triggerId } = request.params as { triggerId: string }
    const readable = await readableTrigger(actorContext, triggerId)
    if (!readable) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    return createApiResponse(AgentTriggerRecordSchema.parse(readable.record))
  })

  app.get('/api/triggers/:triggerId/history', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const { triggerId } = request.params as { triggerId: string }
    const readable = await readableTrigger(actor, triggerId)
    if (!readable) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    const query = parseInput(PaginationParamsSchema, request.query, reply, 'query')
    if (!query) return reply
    const page = await listTriggerDeliveryHistory(deps.prisma, readable.scope, query)
    return createApiResponse(AgentTriggerDeliveryRecordSchema.array().parse(page.data), page.meta)
  })
}
