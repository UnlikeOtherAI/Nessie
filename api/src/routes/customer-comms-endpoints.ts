import { CommsEndpointEnrollInputSchema } from '@nessie/schemas'
import { z } from 'zod'
import { publishContactChange } from '../services/comms/contacts/realtime.js'
import { createApiResponse, parseInput } from '../lib/api.js'
import { sendCommsChannelError } from './comms/channel-error.js'
import { createChannelSync, enrollClientsChannel, listChannelDirectory } from '../services/comms/channels.js'
import {
  activateChannelSender, listChannelGrantCandidates, listChannelGrants, removeChannelGrant,
  setChannelGrant, setChannelMonitor,
} from '../services/comms/channel-access.js'
import {
  ActivateInputSchema, GrantInputSchema, MonitorInputSchema, RemoveGrantInputSchema, SyncInputSchema,
} from '../services/comms/channel-inputs.js'
import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { registerCommsEndpointDirectoryRoutes } from './comms/endpoint-directory.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const GrantParamsSchema = IdParamsSchema.extend({ userId: z.string().uuid() }).strict()

export const registerCustomerCommsEndpointRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const sync = createChannelSync(deps)
  const respond = async <T>(reply: Parameters<typeof sendCommsChannelError>[0], work: () => Promise<T>) => {
    try {
      return createApiResponse(await work())
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  }

  app.get('/api/v1/comms/endpoints', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    return createApiResponse(await listChannelDirectory(prisma, actor))
  })

  registerCommsEndpointDirectoryRoutes(app, deps)

  app.post('/api/v1/comms/endpoints', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const input = parseInput(CommsEndpointEnrollInputSchema, request.body, reply)
    if (!input) return reply
    return respond(reply, () => enrollClientsChannel(prisma, actor, input))
  })

  app.post('/api/v1/comms/endpoints/:id/sync', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = parseInput(SyncInputSchema, request.body, reply)
    if (!params || !body) return reply
    return respond(reply, () => sync(actor, params.id, body))
  })

  app.get('/api/v1/comms/endpoints/:id/grants', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    return respond(reply, () => listChannelGrants(prisma, actor, params.id))
  })

  app.get('/api/v1/comms/endpoints/:id/grant-candidates', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    return respond(reply, () => listChannelGrantCandidates(deps, actor, params.id))
  })

  app.put('/api/v1/comms/endpoints/:id/grants/:userId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(GrantParamsSchema, request.params, reply, 'params')
    const input = parseInput(GrantInputSchema, request.body, reply)
    if (!params || !input) return reply
    return respond(reply, () => setChannelGrant(deps, actor, params.id, params.userId, input))
  })

  app.delete('/api/v1/comms/endpoints/:id/grants/:userId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(GrantParamsSchema, request.params, reply, 'params')
    const input = parseInput(RemoveGrantInputSchema, request.body, reply)
    if (!params || !input) return reply
    return respond(reply, async () => {
      const result = await removeChannelGrant(prisma, actor, params.id, params.userId)
      // Losing a channel also changes which contact links and ticket sources are visible.
      if (actor.tenant.teamId) {
        try { await publishContactChange(deps.realtimeHub, actor.tenant.organizationId, actor.tenant.teamId) }
        catch (error) { app.log.warn({ error }, 'Channel access update broadcast failed') }
      }
      return result
    })
  })

  app.patch('/api/v1/comms/endpoints/:id/monitor', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(MonitorInputSchema, request.body, reply)
    if (!params || !input) return reply
    return respond(reply, () => setChannelMonitor(deps, actor, params.id, input))
  })

  app.post('/api/v1/comms/endpoints/:id/activate', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(ActivateInputSchema, request.body, reply)
    if (!params || !input) return reply
    return respond(reply, () => activateChannelSender(deps, actor, params.id, input))
  })
}
