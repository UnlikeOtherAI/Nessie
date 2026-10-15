import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { CommsSenderRequestSchema } from '@nessie/schemas'
import type { HistoricalPeopleDeps } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readCommsSender, CommsSenderReadError } from '../services/comms/sender-reader.js'
import { requestCommsSenderReply, CommsSenderRequestError } from '../services/comms/sender-request.js'
import { deliverCreatedMessage } from '../services/message-delivery.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'
const Params = z.object({ id: z.string().uuid() }).strict()
const Query = z.object({ identityId: z.string().uuid(), endpointId: z.string().uuid().optional(),
  before: z.string().max(500).optional() }).strict()
export const registerCustomerCommsSenderRoutes = (
  app: FastifyInstance, deps: RouteDeps, historicalPeople: HistoricalPeopleDeps = {},
): void => {
  app.get('/api/comms/conversations/:id/sender', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(Query, request.query, reply, 'query')
    if (!params || !query) return reply
    try {
      const result = await readCommsSender(deps.prisma, actor, { ...query, anchorId: params.id }, historicalPeople)
      return result ? createApiResponse(result) : sendApiError(reply, 404, 'NOT_FOUND', 'Sender not found')
    } catch (error) {
      if (error instanceof CommsSenderReadError || error instanceof SyntaxError) {
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid sender cursor')
      }
      throw error
    }
  })
  app.post('/api/comms/conversations/:id/sender/request', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(Query.omit({ before: true, endpointId: true }), request.query, reply, 'query')
    const input = parseInput(CommsSenderRequestSchema, request.body, reply)
    if (!params || !query || !input) return reply
    try {
      const sent = await requestCommsSenderReply(deps.prisma, actor, params.id, query.identityId,
        CommsSenderRequestSchema.parse(input))
      if (!sent) return sendApiError(reply, 404, 'NOT_FOUND', 'Sender not found')
      if (sent.result.kind === 'created') await deliverCreatedMessage(deps,
        { actorContext: actor, log: request.log, result: sent.result, thread: sent.thread })
      return createApiResponse({ threadId: sent.threadId, messageId: sent.messageId })
    } catch (error) {
      if (error instanceof CommsSenderRequestError) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })
}
