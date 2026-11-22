import type { FastifyInstance } from 'fastify'
import {
  CommsEndpointDisconnectInputSchema,
  CommsEndpointRepliesInputSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../lib/api.js'
import { disconnectChannel, setChannelReplies } from '../services/comms/channel-lifecycle.js'
import { sendCommsChannelError } from './comms/channel-error.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()

/**
 * A Facebook or Instagram channel's own switches: whether Nessie sends
 * replies, and disconnecting it (docs/plans/2026-09-28-comms/meta-channels.md
 * §7). An email channel's sender follows its handover form instead.
 */
export const registerCustomerCommsEndpointLifecycleRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  meta: CommsMetaRuntime | null = null,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/api/comms/endpoints/:id/replies', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEndpointRepliesInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await setChannelReplies(prisma, actor, params.id, input.enabled))
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  })

  app.post('/api/comms/endpoints/:id/disconnect', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEndpointDisconnectInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await disconnectChannel(prisma, actor, params.id, {
        encryptionSecret: deps.encryptionKeyRing, client: meta?.client ?? null, allowClientsEmail: true,
      }))
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  })
}
