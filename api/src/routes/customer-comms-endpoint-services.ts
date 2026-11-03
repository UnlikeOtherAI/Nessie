import type { FastifyInstance, FastifyReply } from 'fastify'
import { resolveConnectionForRun } from '@nessie/browser-cloud'
import { PreparedUoaReadExpired } from '@nessie/runtime'
import {
  CommsEndpointServiceInputSchema,
  CommsEndpointServicePauseInputSchema,
  CommsEndpointServiceRecordSchema,
  CommsEndpointServiceRemoveInputSchema,
  CommsEndpointServicesSchema,
  isAdminActor,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  CommsEndpointServiceError,
  CommsSourceAuthorityError,
  deleteCommsEndpointService,
  findCommsServiceEndpoint,
  listCommsEndpointServices,
  setCommsEndpointService,
  setCommsEndpointServicePaused,
  type CommsServiceWriter,
  type CommsServiceWriterDeps,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { visibleCommsTeamIds } from '../services/comms/access.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const ServiceParamsSchema = z.object({ id: z.string().uuid(), serviceId: z.string().uuid() }).strict()

/** A browser service spends the team's browser: the cascade with no requester. */
export const commsServiceWriterDeps: CommsServiceWriterDeps = {
  teamBrowserAvailable: async (client, scope) =>
    await resolveConnectionForRun(client, { ...scope, requestedByUserId: null }) !== null,
}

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

/** The person as a service writer, inside the selected team they may reach. */
const writerFor = async (deps: RouteDeps, actor: AuthorizedActionContext): Promise<CommsServiceWriter | null> => {
  const [teamId] = await visibleCommsTeamIds(deps.prisma, actor)
  return teamId ? {
    organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    organizationAdmin: isAdminActor(actor), sourceActor: actor,
  } : null
}

/**
 * A Clients channel's services (docs/standards/clients-services.md). Every
 * route is for the channel's managers and the organisation's owners and
 * admins, inside the selected team; anybody else is told the channel does not
 * exist. The writer is `@nessie/team-admin` `setCommsEndpointService`, which
 * `clients_service_configure` calls too.
 */
export const registerCustomerCommsEndpointServiceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const sourceDeps = { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver }
  const actorFor = (request: Parameters<typeof requireActorContext>[0], reply: FastifyReply) => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }
  /** One saved service as its row shows it, after the write committed. */
  const record = async (writer: CommsServiceWriter, endpointId: string, serviceId: string) => {
    const { services } = await listCommsEndpointServices(prisma, {
      id: endpointId, organizationId: writer.organizationId, teamId: writer.teamId,
    }, sourceDeps, { serviceId })
    return CommsEndpointServiceRecordSchema.parse(services[0])
  }

  app.get('/api/comms/endpoints/:id/services', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!actor || !params) return reply
    const writer = await writerFor(deps, actor)
    const endpoint = writer && await findCommsServiceEndpoint(prisma, writer, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Channel not found')
    try {
      return createApiResponse(CommsEndpointServicesSchema.parse(
        await listCommsEndpointServices(prisma, endpoint, sourceDeps)))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.put('/api/comms/endpoints/:id/services/:serviceId', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(ServiceParamsSchema, request.params, reply, 'params')
    const input = params && parseInput(CommsEndpointServiceInputSchema, request.body, reply)
    if (!params || !input) return reply
    const writer = await writerFor(deps, actor)
    if (!writer) return sendApiError(reply, 404, 'NOT_FOUND', 'Channel or service not found')
    try {
      await setCommsEndpointService(prisma, { writer, endpointId: params.id, serviceId: params.serviceId,
        service: input }, commsServiceWriterDeps)
      return createApiResponse(await record(writer, params.id, params.serviceId))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.put('/api/comms/endpoints/:id/services/:serviceId/pause', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(ServiceParamsSchema, request.params, reply, 'params')
    const input = params && parseInput(CommsEndpointServicePauseInputSchema, request.body, reply)
    if (!params || !input) return reply
    const writer = await writerFor(deps, actor)
    if (!writer) return sendApiError(reply, 404, 'NOT_FOUND', 'Channel or service not found')
    try {
      await setCommsEndpointServicePaused(prisma, { writer, endpointId: params.id, serviceId: params.serviceId,
        paused: input.paused })
      return createApiResponse(await record(writer, params.id, params.serviceId))
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.delete('/api/comms/endpoints/:id/services/:serviceId', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(ServiceParamsSchema, request.params, reply, 'params')
    const input = params && parseInput(CommsEndpointServiceRemoveInputSchema, request.body, reply)
    if (!params || !input) return reply
    const writer = await writerFor(deps, actor)
    if (!writer) return sendApiError(reply, 404, 'NOT_FOUND', 'Channel or service not found')
    try {
      return createApiResponse(await deleteCommsEndpointService(prisma, { writer, endpointId: params.id,
        serviceId: params.serviceId }))
    } catch (error) {
      return refused(reply, error)
    }
  })
}
