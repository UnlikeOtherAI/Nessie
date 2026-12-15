import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { ExecutorRenameSchema } from '@nessie/schemas'
import { renameExecutor } from '@nessie/executor-manage'
import { createApiResponse, parseInput } from '../lib/api.js'
import { sendExecutorError } from './executor-route-errors.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ executorId: z.string().uuid() }).strict()

/** `PATCH /api/v1/executors/:executorId` — a computer's name, for the people who manage it. */
export const registerExecutorRenameRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  app.patch('/api/v1/executors/:executorId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply)
    const body = parseInput(ExecutorRenameSchema, request.body, reply)
    if (!params || !body) return reply
    try {
      const renamed = await renameExecutor(deps.prisma, actor, { executorId: params.executorId, label: body.label })
      // Every list names the computer, so they hear about it the way they hear of a status change.
      await notifyExecutorStatus(deps, request.log, params.executorId, actor.tenant.organizationId)
      return createApiResponse(renamed)
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
}
