import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { CommsSenderRequestSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { CommsSenderQuerySchema, readCommsSender, CommsSenderReadError } from '../services/comms/sender-reader.js'
import { CommsSenderRequestError } from '../services/comms/sender-request.js'
import { prepareCommsSenderRequest } from '../services/comms/sender-prepare.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'
const Params = z.object({ id: z.string().uuid() }).strict()
const Query = CommsSenderQuerySchema
export const registerCustomerCommsSenderRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/v1/comms/conversations/:id/sender', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(Query, request.query, reply, 'query')
    if (!params || !query) return reply
    try {
      const result = await readCommsSender(deps.prisma, actor, { ...query, anchorId: params.id })
      return result ? createApiResponse(result) : sendApiError(reply, 404, 'NOT_FOUND', 'Sender not found')
    } catch (error) {
      if (error instanceof CommsSenderReadError || error instanceof SyntaxError) {
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid sender cursor')
      }
      throw error
    }
  })
  app.post('/api/v1/comms/conversations/:id/sender/request', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(Query.omit({ before: true, endpointId: true }), request.query, reply, 'query')
    const input = parseInput(CommsSenderRequestSchema, request.body, reply)
    if (!params || !query || !input) return reply
    try {
      const sent = await prepareCommsSenderRequest(deps, request.log)(actor, params.id, query.identityId, input)
      return sent ? createApiResponse(sent) : sendApiError(reply, 404, 'NOT_FOUND', 'Sender not found')
    } catch (error) {
      if (error instanceof CommsSenderRequestError) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })
}
