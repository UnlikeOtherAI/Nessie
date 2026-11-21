import { SalesRulesSchema, SalesRulesUpdateSchema, SalesStageCorrectionSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../../lib/api.js'
import { correctSalesStage, salesLifecycleSettings } from '../../services/comms/sales-lifecycle.js'
import { outboxRouteAccess } from './outbox-access.js'
import type { RouteDeps } from '../types.js'

const IdParams = z.object({ id: z.string().uuid() }).strict()

export const registerSalesLifecycleRoutes = (app: FastifyInstance, deps: RouteDeps, access = outboxRouteAccess(deps)) => {
  const { actorFor, mutatorFor, fail } = access
  app.get('/api/comms/outbox/lifecycle', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    try { return createApiResponse(SalesRulesSchema.parse(await salesLifecycleSettings(deps, actor))) }
    catch (error) { return fail(reply, error) }
  })
  app.patch('/api/comms/outbox/lifecycle', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const changes = actor && parseInput(SalesRulesUpdateSchema, request.body, reply)
    if (!actor || !changes) return reply
    try { return createApiResponse(SalesRulesSchema.parse(await salesLifecycleSettings(deps, actor, changes))) }
    catch (error) { return fail(reply, error) }
  })

  app.patch('/api/comms/conversations/:id/lifecycle', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const input = params && parseInput(SalesStageCorrectionSchema, request.body, reply)
    if (!actor || !params || !input) return reply
    try { return createApiResponse(await correctSalesStage(deps, actor, params.id, input)) }
    catch (error) { return fail(reply, error) }
  })
}
