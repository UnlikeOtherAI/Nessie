import type { FastifyInstance } from 'fastify'
import { CommsEndpointSchema } from '@nessie/schemas'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../../lib/api.js'
import { getClientsChannel } from '../../services/comms/channels.js'
import { sendCommsChannelError } from './channel-error.js'
import type { RouteDeps } from '../types.js'

/** The endpoint list's own presenter, restricted to one live directory row. */
export const registerCommsEndpointDirectoryRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const paramsSchema = z.object({ id: z.string().uuid() }).strict()
  app.get('/api/v1/comms/endpoints/:id', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(paramsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(CommsEndpointSchema.parse(await getClientsChannel(deps.prisma, actor, params.id)))
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  })
}
