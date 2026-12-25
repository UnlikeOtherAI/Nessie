import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { CommsConversationChangeError } from '../services/comms/conversation-changes.js'
import { setCommsMessageNoReplyNeeded } from '../services/comms/message-disposition.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { publishCommsTeamHint } from '../realtime/publish-invalidation.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const InputSchema = z.object({ expectedRevision: z.number().int().positive() }).strict()

export const registerCustomerCommsDispositionRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const change = async (
    request: Parameters<RouteDeps['requireActorContext']>[0],
    reply: Parameters<typeof sendApiError>[0],
    reverse: boolean,
  ) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(InputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      const updated = await setCommsMessageNoReplyNeeded(
        deps.prisma, actor, params.id, input.expectedRevision, !reverse,
      )
      publishCommsTeamHint(deps.realtimeHub, actor)
      return createApiResponse(updated)
    } catch (error) {
      if (!(error instanceof CommsConversationChangeError)) throw error
      return sendApiError(reply, error.status, error.code, error.message)
    }
  }

  app.post('/api/v1/comms/messages/:id/no-reply-needed', (request, reply) =>
    change(request, reply, false))
  app.delete('/api/v1/comms/messages/:id/no-reply-needed', (request, reply) =>
    change(request, reply, true))
}
