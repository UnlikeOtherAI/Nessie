import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { requestExecutorSoftwareUpdate } from '@nessie/executor-manage'
import { createApiResponse, parseInput } from '../lib/api.js'
import { sendExecutorError } from './executor-route-errors.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ executorId: z.string().uuid() }).strict()
const Body = z.object({}).strict()
export const registerExecutorSoftwareRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/executors/:executorId/software/update', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply)
    const body = parseInput(Body, request.body, reply)
    if (!params || !body) return reply
    try {
      const result = await requestExecutorSoftwareUpdate(deps.prisma, actor, params.executorId)
      await notifyExecutorStatus(deps, request.log, params.executorId, actor.tenant.organizationId)
      return createApiResponse(result)
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
}
