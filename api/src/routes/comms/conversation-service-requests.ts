import { CommsConversationServiceRequestsSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { listConversationServiceRequests } from '../../services/comms/conversation-service-requests.js'
import type { RouteDeps } from '../types.js'

const ConversationParams = z.object({ id: z.string().uuid() }).strict()

/**
 * `GET /api/v1/comms/conversations/:id/service-requests` — the requests a
 * conversation's customer messages led to, for the Inbox's activity line
 * under each (docs/standards/clients-services.md → "Admin surface"). Whoever
 * may read the conversation may read its requests; the activity thread the
 * line links to keeps its own gate.
 */
export const registerCommsConversationServiceRequestRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/v1/comms/conversations/:id/service-requests', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ConversationParams, request.params, reply, 'params')
    if (!params) return reply
    const requests = await listConversationServiceRequests(deps.prisma, actor, params.id)
    if (!requests) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    return createApiResponse(CommsConversationServiceRequestsSchema.parse({ requests }))
  })
}
