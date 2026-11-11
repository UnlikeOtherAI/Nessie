import type { FastifyInstance } from 'fastify'
import { CommsEndpointSchema, isAdminActor } from '@nessie/schemas'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { commsEndpointRecord, commsEndpointRecordInclude } from '../../services/comms/endpoint-record.js'
import type { RouteDeps } from '../types.js'
import { commsEndpointVisibleTo } from '@nessie/team-admin'

/** The endpoint list's own presenter, restricted to one live directory row. */
export const registerCommsEndpointDirectoryRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const paramsSchema = z.object({ id: z.string().uuid() }).strict()
  app.get('/api/comms/endpoints/:id', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(paramsSchema, request.params, reply, 'params')
    if (!params) return reply
    const teamIds = await visibleCommsTeamIds(deps.prisma, actor)
    const endpoint = await deps.prisma.commsEndpoint.findFirst({ where: {
      id: params.id, organizationId: actor.tenant.organizationId, teamId: { in: teamIds },
      AND: [commsEndpointVisibleTo(actor.actor.actorId)],
    }, include: commsEndpointRecordInclude(actor.actor.actorId) })
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    return createApiResponse(CommsEndpointSchema.parse(commsEndpointRecord(endpoint, { isAdmin: isAdminActor(actor) })))
  })
}
