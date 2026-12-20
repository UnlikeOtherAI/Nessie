import { T3LocalThreadIdSchema, T3ThreadOrganizeResultSchema, T3ThreadOrganizeSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../lib/api.js'
import { organizeT3ForPerson } from '../services/dev-thread-organize.js'
import type { RouteDeps } from './types.js'

export function registerDevThreadOrganizeRoutes(app: FastifyInstance, deps: RouteDeps) {
  const local = z.object({ executorId: z.string().uuid(), threadId: T3LocalThreadIdSchema })
  const linked = z.object({ sessionId: z.string().uuid() })
  const routes = [
    '/api/v1/executors/:executorId/t3-sessions/:threadId/organize',
    '/api/v1/executors/dev/sessions/:sessionId/organize',
  ]
  for (const path of routes) app.post(path, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.union([local, linked]), request.params, reply)
    if (!params) return reply
    const input = parseInput(T3ThreadOrganizeSchema, request.body, reply)
    if (!input) return reply
    reply.header('Cache-Control', 'no-store')
    return createApiResponse(T3ThreadOrganizeResultSchema.parse(await organizeT3ForPerson(deps, actor, params, input)))
  })
}
