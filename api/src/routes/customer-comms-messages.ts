import type { FastifyInstance } from 'fastify'
import { CommsMessageListResponseSchema } from '@nessie/schemas'
import { retryCommsMessageAttachments } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { loadCommsConversationAccess } from '../services/comms/access.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { loadCommsMessagePage, parseCommsMessageCursor } from '../services/comms/message-page.js'
import type { RouteDeps } from './types.js'
import { registerCommsCrmMessageSuggestionRoutes } from './comms/crm-message-suggestions.js'

const ParamsSchema = z.object({ id: z.string().uuid() }).strict()
const QuerySchema = z.object({ before: z.string().min(1).max(500).optional() }).strict()

export const registerCustomerCommsMessageRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerCommsCrmMessageSuggestionRoutes(app, deps)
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
      await loadCommsMessagePage(deps.prisma, access.conversation, before),
    ))
  })

  // Fetch a customer's files again once the download was given up on. Only a
  // person who manages every channel the conversation is on may ask; anyone
  // else sees the message exactly as a missing one.
  app.post('/api/comms/messages/:id/attachments/retry', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(ParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const message = await deps.prisma.commsMessage.findUnique({
      where: { id: params.id }, select: { conversationId: true },
    })
    const access = message ? await loadCommsConversationAccess(deps.prisma, actor, message.conversationId) : null
    if (!message || !access) return sendApiError(reply, 404, 'NOT_FOUND', 'Message not found')
    if (!access.permissions.canManage) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only a person who manages this channel can retry its files')
    }
    return createApiResponse({ retried: await retryCommsMessageAttachments(deps.prisma, params.id) })
  })
}
