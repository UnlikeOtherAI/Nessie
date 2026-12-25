import { SalesRulesSchema, SalesRulesUpdateSchema, SalesStageCorrectionSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../../lib/api.js'
import { OutboxError } from '@nessie/team-admin'
import { conversationSalesStage, salesLifecycleSettings } from '../../services/comms/sales-lifecycle.js'
import { outboxRouteAccess } from './outbox-access.js'
import { publishCommsTeamHint, publishContactsTeamHint } from '../../realtime/publish-invalidation.js'
import type { RouteDeps } from '../types.js'

const IdParams = z.object({ id: z.string().uuid() }).strict()

export const registerSalesLifecycleRoutes = (app: FastifyInstance, deps: RouteDeps,
  access = outboxRouteAccess(deps)) => {
  const { actorFor, mutatorFor, fail } = access
  app.get('/api/v1/comms/outbox/lifecycle', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    try { return createApiResponse(SalesRulesSchema.parse(await salesLifecycleSettings(deps, actor))) }
    catch (error) { return fail(reply, error) }
  })
  app.patch('/api/v1/comms/outbox/lifecycle', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const changes = actor && parseInput(SalesRulesUpdateSchema, request.body, reply)
    if (!actor || !changes) return reply
    try {
      const rules = SalesRulesSchema.parse(await salesLifecycleSettings(deps, actor, changes))
      publishCommsTeamHint(deps.realtimeHub, actor)
      publishContactsTeamHint(deps.realtimeHub, actor)
      return createApiResponse(rules)
    }
    catch (error) { return fail(reply, error) }
  })

  const assignment = '/api/v1/comms/conversations/:id/lifecycle'
  app.get(assignment, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const input = params && parseInput(SalesStageCorrectionSchema.pick({ streamId: true }), request.query, reply, 'query')
    if (!actor || !params || !input) return reply
    try { return createApiResponse(await conversationSalesStage(deps, actor, params.id, input.streamId)) }
    catch (error) {
      if (error instanceof OutboxError && (error.status === 403 || error.status === 404)) return createApiResponse(null)
      return fail(reply, error)
    }
  })
  app.patch(assignment, async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const input = params && parseInput(SalesStageCorrectionSchema, request.body, reply)
    if (!actor || !params || !input) return reply
    try {
      const updated = await conversationSalesStage(deps, actor, params.id, input.streamId, input)
      publishCommsTeamHint(deps.realtimeHub, actor)
      return createApiResponse(updated)
    }
    catch (error) { return fail(reply, error) }
  })
}
