import type { FastifyInstance } from 'fastify'
import {
  DeviceTokenRecordSchema,
  RegisterDeviceRequestSchema,
} from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { enrollNativePushEndpoint, retireNativePushEndpoint } from '../services/push-endpoint-lifecycle.js'
import type { RouteDeps } from './types.js'

/**
 * Device-token registry endpoints.
 *
 * Mobile apps register the native APNs/FCM device token on every launch so the
 * push pipeline can target a user's devices. Tokens are user-scoped: a caller
 * only ever registers/removes tokens for themselves, within their own tenant.
 */
export const registerDeviceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps

  // POST /api/devices — register or refresh a native device token. A token is
  // one physical installation. A cross-account transfer requires its retained
  // proof or its pre-registered recovery key, then atomically moves it without
  // leaking old alerts.
  app.post('/api/devices', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(RegisterDeviceRequestSchema, request.body, reply)
    if (!body) {
      return reply
    }

    const result = await enrollNativePushEndpoint(prisma, actorContext, body)
    if (result.kind !== 'registered') {
      if (result.kind === 'stale') {
        sendApiError(reply, 409, 'DEVICE_REGISTRATION_STALE', 'This device registration has been superseded.')
      } else {
        sendApiError(reply, 403, 'DEVICE_OWNERSHIP_PROOF_REQUIRED', 'This device must approve its account switch.')
      }
      return reply
    }
    const { device } = result

    return reply.code(201).send(
      createApiResponse(
        DeviceTokenRecordSchema.parse({
          id: device.id,
          platform: device.platform,
          token: device.token,
          appVersion: device.appVersion ?? undefined,
          apnsEnvironment: device.apnsEnvironment ?? undefined,
          ownershipProof: result.ownershipProof,
          selectionGeneration: result.binding.selectionGeneration,
          handoffGeneration: result.binding.handoffGeneration,
          lastSeenAt: device.lastSeenAt.toISOString(),
          createdAt: device.createdAt.toISOString(),
        }),
      ),
    )
  })

  // DELETE /api/devices/:token — unregister the caller's own token. The record
  // becomes a non-deliverable tombstone instead of being deleted: preserving a
  // generation newer than this session rejects any request already in flight.
  app.delete('/api/devices/:token', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const params = parseInput(RegisterDeviceRequestSchema.pick({ token: true }), request.params, reply)
    if (!params) return reply
    await retireNativePushEndpoint(prisma, actorContext, params.token)

    return reply.code(204).send()
  })
}
