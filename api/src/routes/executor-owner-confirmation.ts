import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput } from '../lib/api.js'
import { confirmExecutorOwner } from '../services/executor-owner-confirmation.js'
import { executorOwnerGrantDeps } from '../services/executor-owner-grant.js'
import { sendExecutorError } from './executor-route-errors.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ executorId: z.string().uuid() }).strict()

/** `POST /api/v1/executors/:executorId/owner-confirmation` — the pairing owner restores a computer's owner proof. */
export const registerExecutorOwnerConfirmationRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/v1/executors/:executorId/owner-confirmation', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply)
    if (!params) return reply
    try {
      const result = await confirmExecutorOwner(deps.prisma, actor, params.executorId,
        { ...deps.executorAuthorityTransport, assuranceResolver: deps.uoaAssuranceResolver },
        executorOwnerGrantDeps(deps))
      await notifyExecutorStatus(deps, request.log, params.executorId, actor.tenant.organizationId)
      return createApiResponse(result)
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
}
