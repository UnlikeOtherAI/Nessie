import type { FastifyInstance } from 'fastify'
import {
  CommsEndpointDisconnectInputSchema,
  CommsEndpointRenameInputSchema, CommsEndpointRepliesInputSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../lib/api.js'
import { disconnectChannel, renameChannel, setChannelReplies } from '../services/comms/channel-lifecycle.js'
import { sendCommsChannelError } from './comms/channel-error.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()

/**
 * Disconnect an email, Facebook or Instagram channel, or switch replies on a
 * Meta channel. An email channel's sender follows its handover form.
 */
export const registerCustomerCommsEndpointLifecycleRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  meta: CommsMetaRuntime | null = null,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/api/v1/comms/endpoints/:id/replies', async (request, reply) => {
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

  // A channel's name. One on an IMAP/SMTP mailbox is renamed with that mailbox.
  app.post('/api/v1/comms/endpoints/:id/label', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEndpointRenameInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await renameChannel(prisma, actor, params.id, input.label))
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  })

  app.post('/api/v1/comms/endpoints/:id/disconnect', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEndpointDisconnectInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await disconnectChannel(prisma, actor, params.id, {
        encryptionSecret: deps.encryptionKeyRing, client: meta?.client ?? null,
      }))
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  })
}
