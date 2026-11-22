import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  CommsEndpointDisconnectInputSchema,
  CommsEndpointRepliesInputSchema,
} from '@nessie/schemas'
import {
  CommsMetaConnectionError,
  disconnectClientsEmail,
  disconnectCommsMetaEndpoint,
  setCommsMetaEndpointReplies,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { disconnectClientsWhatsApp, disconnectSharedGmail } from '../services/comms/channel-disconnect.js'
import { findManagedCommsEndpoint } from '../services/comms/endpoint-manager.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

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
 * §7). An email channel's sender follows its handover form instead. The same
 * Disconnect ends a direct WhatsApp number, a shared Gmail and a Clients-only
 * mailbox; their history stays with the channel's audience.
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

  app.post('/api/comms/endpoints/:id/disconnect', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEndpointDisconnectInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const target = { endpointId: endpoint.id, organizationId: endpoint.organizationId, userId: actor.actor.actorId }
    if (endpoint.provider === 'whatsapp' || (endpoint.provider === 'email' && endpoint.gmailProviderAccountId)) {
      const disconnected = endpoint.provider === 'whatsapp'
        ? await disconnectClientsWhatsApp(prisma, target) : await disconnectSharedGmail(prisma, target)
      return disconnected ? createApiResponse({ disconnected: true })
        : sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    }
    if (endpoint.provider === 'email' && endpoint.grantRequired) {
      const disconnected = await disconnectClientsEmail(prisma, {
        endpointId: endpoint.id, organizationId: endpoint.organizationId,
        teamId: endpoint.teamId, userId: actor.actor.actorId,
      })
      return disconnected ? createApiResponse({ disconnected: true })
        : sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    }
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
