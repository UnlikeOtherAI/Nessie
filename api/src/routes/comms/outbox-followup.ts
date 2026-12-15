import { OutboxFollowupInputSchema } from '@nessie/schemas'
import { OutboxError } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { prepareHumanOutboxFollowup } from '../../services/comms/outbox-followup.js'
import { CommsReplyFailure } from '../../services/comms/reply.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'

const paramsSchema = z.object({ id: z.string().uuid() }).strict()

export const registerOutboxFollowupRoute = (app: FastifyInstance, deps: RouteDeps) => {
  app.post('/api/v1/comms/conversations/:id/outbox-drafts', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)
      || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(paramsSchema, request.params, reply, 'params')
    if (!params) return reply
    const input = parseInput(OutboxFollowupInputSchema, request.body, reply)
    if (!input) return reply
    try {
      return createApiResponse(await prepareHumanOutboxFollowup(deps.prisma, actor, params.id, input))
    } catch (error) {
      if (error instanceof CommsReplyFailure || error instanceof OutboxError) {
        return sendApiError(reply, error.status, error.code, error.message)
      }
      throw error
    }
  })
}
