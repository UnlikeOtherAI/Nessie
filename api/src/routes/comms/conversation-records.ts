import { CommsConversationRecordsSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { listConversationRecords } from '../../services/comms/conversation-records.js'
import type { RouteDeps } from '../types.js'

const ConversationParams = z.object({ id: z.string().uuid() }).strict()

/**
 * `GET /api/comms/conversations/:id/records` — what the channel's agent
 * recorded with `clients_record`, and the customer messages the screening
 * flagged, for the Inbox's lines under each message
 * (docs/standards/clients-records.md → "Admin surface"). Whoever may read the
 * conversation may read them.
 */
export const registerCommsConversationRecordRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/comms/conversations/:id/records', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ConversationParams, request.params, reply, 'params')
    if (!params) return reply
    const records = await listConversationRecords(deps.prisma, actor, params.id)
    if (!records) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    return createApiResponse(CommsConversationRecordsSchema.parse(records))
  })
}
