import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { ExecutorSoftwareUpdateRequestSchema } from '@nessie/schemas'
import { requestExecutorSoftwareUpdate } from '@nessie/executor-manage'

import { createApiResponse, parseInput } from '../lib/api.js'
import { sendExecutorError } from './executor-route-errors.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import type { RouteDeps } from './types.js'

export const registerExecutorSoftwareUpdateRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/executors/:executorId/software-update', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ executorId: z.string().uuid() }).strict(), request.params, reply)
    const body = parseInput(ExecutorSoftwareUpdateRequestSchema.pick({ requestId: true }), request.body, reply)
    if (!params || !body) return reply
    try {
      const result = await requestExecutorSoftwareUpdate(deps.prisma, actor, { ...params, ...body })
      await notifyExecutorStatus(deps, request.log, params.executorId, actor.tenant.organizationId)
      return createApiResponse(ExecutorSoftwareUpdateRequestSchema.parse(result))
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
}
