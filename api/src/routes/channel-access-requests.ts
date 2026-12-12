import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { parseInput, sendApiError } from '../lib/api.js'
import { changeChannelAccess } from '../services/channel-access-requests.js'
import { publishMessageNew } from '../services/message-delivery.js'
import { buildChannelRealtimeScopes } from '../services/realtime-events.js'
import type { RouteDeps } from './types.js'

export const registerChannelAccessRequests = (app: FastifyInstance, deps: RouteDeps) => {
  const handle = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ channelId: z.string().uuid(), requestId: z.string().uuid().optional() }),
      request.params, reply, 'params')
    if (!params) return reply
    const { channelId, requestId } = params
    const result = await changeChannelAccess(deps.prisma, actor, channelId, requestId)
    if (!result) return sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel or request unavailable')
    if (result.message) {
      await publishMessageNew({ realtimeHub: deps.realtimeHub, buildChannelRealtimeScopes }, {
        channel: { id: channelId, organizationId: actor.tenant.organizationId, visibility: 'protected' },
        message: result.message, threadId: result.message.threadId,
      }).catch(error => request.log.error({ err: error }, 'Channel access notice delivery failed'))
    }
    return reply.code(204).send()
  }
  app.post('/api/v1/messaging/channels/:channelId/access-requests', handle)
  app.post('/api/v1/messaging/channels/:channelId/access-requests/:requestId/grant', handle)
}
