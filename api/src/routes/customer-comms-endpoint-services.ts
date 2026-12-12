import type { FastifyInstance, FastifyReply } from 'fastify'
import { PreparedUoaReadExpired } from '@nessie/runtime'
import {
  CommsEndpointServiceInputSchema,
  CommsEndpointServicePauseInputSchema,
  CommsEndpointServiceRecordSchema,
  CommsEndpointServiceRemoveInputSchema,
  CommsEndpointServicesSchema,
} from '@nessie/schemas'
import {
  CommsEndpointServiceError,
  CommsSourceAuthorityError,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createCommsEndpointServiceAccess } from '../services/comms/endpoint-services.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const ServiceParamsSchema = z.object({ id: z.string().uuid(), serviceId: z.string().uuid() }).strict()

const refused = (reply: FastifyReply, error: unknown) => {
  if (error instanceof CommsEndpointServiceError) {
    return sendApiError(reply, error.status, error.code, error.message)
  }
  if (error instanceof CommsSourceAuthorityError && error.status === 'denied') {
    return sendApiError(reply, 404, 'NOT_FOUND', 'Channel or service not found')
  }
  if (error instanceof CommsSourceAuthorityError || error instanceof PreparedUoaReadExpired
    || error instanceof Error && error.message === 'UOA_AUTHORIZATION_UNAVAILABLE') {
    return sendApiError(reply, 503, 'AUTHORIZATION_UNAVAILABLE', 'Account authority must be refreshed. Try again.')
  }
  throw error
}

/**
 * A Clients channel's services (docs/standards/clients-services.md). Every
 * route is for the channel's managers and the organisation's owners and
 * admins, inside the selected team; anybody else is told the channel does not
 * exist. The writer is `@nessie/team-admin` `setCommsEndpointService`, which
 * `clients_service_configure` calls too.
 */
export const registerCustomerCommsEndpointServiceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { requireActorContext, requireUserActor } = deps
  const services = createCommsEndpointServiceAccess(deps)
  const actorFor = (request: Parameters<typeof requireActorContext>[0], reply: FastifyReply) => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }
  app.get('/api/v1/comms/endpoints/:id/services', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!actor || !params) return reply
    try {
      return createApiResponse(CommsEndpointServicesSchema.parse(
        await services.list(actor, params.id)))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.put('/api/v1/comms/endpoints/:id/services/:serviceId', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(ServiceParamsSchema, request.params, reply, 'params')
    const input = params && parseInput(CommsEndpointServiceInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(CommsEndpointServiceRecordSchema.parse(
        await services.save(actor, params.id, params.serviceId, input)))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.put('/api/v1/comms/endpoints/:id/services/:serviceId/pause', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(ServiceParamsSchema, request.params, reply, 'params')
    const input = params && parseInput(CommsEndpointServicePauseInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(CommsEndpointServiceRecordSchema.parse(
        await services.pause(actor, params.id, params.serviceId, input.paused)))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.delete('/api/v1/comms/endpoints/:id/services/:serviceId', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(ServiceParamsSchema, request.params, reply, 'params')
    const input = params && parseInput(CommsEndpointServiceRemoveInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await services.remove(actor, params.id, params.serviceId))
    } catch (error) {
      return refused(reply, error)
    }
  })
}
