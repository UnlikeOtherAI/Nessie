import { readExecutorMonitor } from '@nessie/executor-manage'
import { ExecutorMonitorViewSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export const registerExecutorMonitorRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/v1/executors/:executorId/monitor', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ executorId: z.string().uuid() }).strict(), request.params, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    const result = await readExecutorMonitor(deps.prisma, deps.encryptionKeyRing, actor, params.executorId)
    if (!result) return sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
    return createApiResponse(ExecutorMonitorViewSchema.parse(result))
  })
}
