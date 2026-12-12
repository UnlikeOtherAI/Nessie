import type { FastifyInstance } from 'fastify'
import {
  DeviceTokenRecordSchema,
  RegisterDeviceRequestSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import {
  parseInput,
  parseRequest,
  sendApiError,
  sendCreated,
  sendNoContent,
} from '../../../platform/http.js'
import { registerDeviceToken } from '../services/device-token-registration.js'
import { nextPushRegistrationGeneration } from '../services/push-registration-generation.js'
import type { MessagingSectionDeps } from '../deps.js'

const DeviceTokenParamsSchema = z.object({ token: z.string().min(1) })

/**
 * Device-token registry endpoints.
 *
 * Mobile apps register the native APNs/FCM device token on every launch so the
 * push pipeline can target a user's devices. Tokens are user-scoped: a caller
 * only ever registers/removes tokens for themselves, within their own tenant.
 */
export const registerDeviceRoutes = (app: FastifyInstance, deps: MessagingSectionDeps): void => {
  const { prisma, requireActorContext } = deps

  // POST /devices — register or refresh a native device token.
  app.post('/devices', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(RegisterDeviceRequestSchema, request.body, reply)
    if (!body) {
      return reply
    }

    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId

    const registrationVersion = BigInt(actorContext.actionContext.pushRegistrationVersion ?? '0')
    const result = await registerDeviceToken(prisma, { ...body, organizationId, registrationVersion, userId })
    if (result.kind === 'ownership_proof_required') {
      sendApiError(reply, 403, 'DEVICE_OWNERSHIP_PROOF_REQUIRED', 'This device must approve its account switch.')
      return reply
    }
    const { device } = result

    return sendCreated(
      reply,
      DeviceTokenRecordSchema.parse({
        id: device.id,
        platform: device.platform,
        token: device.token,
        appVersion: device.appVersion ?? undefined,
        apnsEnvironment: device.apnsEnvironment ?? undefined,
        ownershipProof: result.kind === 'registered' ? result.ownershipProof : undefined,
        lastSeenAt: device.lastSeenAt.toISOString(),
        createdAt: device.createdAt.toISOString(),
      }),
    )
  })

  // DELETE /devices/:token — unregister the caller's own token. The record
  // becomes a non-deliverable tombstone instead of being deleted: preserving a
  // generation newer than this session rejects any request already in flight.
  app.delete('/devices/:token', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest({ params: DeviceTokenParamsSchema }, request, reply)
    if (!parsed) {
      return reply
    }
    const { token } = parsed.params

    const tombstoneVersion = await nextPushRegistrationGeneration(prisma)
    await prisma.deviceToken.updateMany({
      where: {
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
        token,
      },
      data: { inactiveAt: new Date(), registrationVersion: tombstoneVersion },
    })

    return sendNoContent(reply)
  })
}
