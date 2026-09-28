import type { FastifyInstance } from 'fastify'
import { CommsMessageListResponseSchema } from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { loadCommsConversationAccess } from '../services/comms/access.js'
import { loadCommsMessagePage, parseCommsMessageCursor } from '../services/comms/message-page.js'
import type { RouteDeps } from './types.js'

const ParamsSchema = z.object({ id: z.string().uuid() }).strict()
const QuerySchema = z.object({ before: z.string().min(1).max(500).optional() }).strict()

export const registerCustomerCommsMessageRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/comms/conversations/:id/messages', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ParamsSchema, request.params, reply, 'params')
    const query = parseInput(QuerySchema, request.query, reply, 'query')
    if (!params || !query) return reply
    const access = await loadCommsConversationAccess(deps.prisma, actor, params.id)
    if (!access) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    const before = query.before ? parseCommsMessageCursor(query.before, params.id) : undefined
    if (before === null) return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid message cursor')
    return createApiResponse(CommsMessageListResponseSchema.parse(
      await loadCommsMessagePage(deps.prisma, params.id, before),
    ))
  })
}
