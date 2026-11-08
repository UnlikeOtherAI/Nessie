import { listExecutorRunSessions } from '@nessie/executor-manage'
import { ExecutorRunSessionListResponseSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

/** What agents are doing on one computer now (docs/sessions-and-concurrency.md). */
export const registerExecutorRunSessionRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/executors/:executorId/run-sessions', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const { executorId } = request.params as { executorId: string }
    const sessions = await listExecutorRunSessions(deps.prisma, actorContext, executorId)
    if (!sessions) {
      sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Executor not found')
      return reply
    }
    return createApiResponse(ExecutorRunSessionListResponseSchema.parse(sessions))
  })
}
