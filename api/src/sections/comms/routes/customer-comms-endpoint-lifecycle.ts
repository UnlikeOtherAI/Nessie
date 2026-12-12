import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  CommsEndpointDisconnectInputSchema,
  CommsEndpointRepliesInputSchema,
} from '@nessie/schemas'
import {
  CommsMetaConnectionError,
  disconnectCommsMetaEndpoint,
  setCommsMetaEndpointReplies,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import { findManagedCommsEndpoint } from '../services/comms/endpoint-manager.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { CommsSectionDeps } from '../deps.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()

const refused = (reply: FastifyReply, error: unknown) => {
  if (error instanceof CommsMetaConnectionError) {
    return sendApiError(reply, error.status, error.code, error.message)
  }
  throw error
}

/**
 * A Facebook or Instagram channel's own switches: whether Nessie sends
 * replies, and disconnecting it (docs/plans/2026-09-28-comms/meta-channels.md
 * §7). An email channel's sender follows its handover form instead.
 */
export const registerCustomerCommsEndpointLifecycleRoutes = (
  app: FastifyInstance,
  deps: CommsSectionDeps,
  meta: CommsMetaRuntime | null = null,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/endpoints/:id/replies', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEndpointRepliesInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    try {
      const { status } = await setCommsMetaEndpointReplies(prisma, {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        enabled: input.enabled,
        actorUserId: actor.actor.actorId,
      })
      return createApiResponse({ repliesEnabled: status === 'active', status })
    } catch (error) {
      return refused(reply, error)
    }
  })

  app.post('/endpoints/:id/disconnect', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEndpointDisconnectInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    try {
      await disconnectCommsMetaEndpoint(prisma, {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        actorUserId: actor.actor.actorId,
      }, { encryptionSecret: deps.encryptionKeyRing, client: meta?.client ?? null })
      return createApiResponse({ disconnected: true })
    } catch (error) {
      return refused(reply, error)
    }
  })
}
