import type { FastifyInstance } from 'fastify'
import type { PushSurface } from '@nessie/schemas'
import { PresenceHeartbeatBodySchema, PushSurfaceHeartbeatBodySchema } from '../contracts/users-presence.js'
import { createApiResponse, parseInput } from '../lib/api.js'
import { recordHeartbeat } from '../services/presence.js'
import { recordPushSurfacePresence } from '../services/push-surface-presence.js'
import type { RouteDeps } from './types.js'

const BodySchema = PushSurfaceHeartbeatBodySchema.merge(PresenceHeartbeatBodySchema)

/** One admission and one wire request, preserving both existing presence writers. */
export const registerShellHeartbeatRoutes = (
  app: FastifyInstance, deps: RouteDeps,
  effects = { recordHeartbeat, recordPushSurfacePresence },
): void => {
  app.post('/api/shell/heartbeat', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(BodySchema, request.body, reply)
    if (!body) return reply
    await effects.recordHeartbeat(deps.prisma, actor.actor.actorId, actor.tenant.organizationId, body.active)
    await effects.recordPushSurfacePresence(deps.prisma, {
      clientId: body.clientId, sequence: BigInt(body.sequence), surface: body.surface as PushSurface | null,
      organizationId: actor.tenant.organizationId, sessionId: actor.actionContext.sessionId ?? '',
      userId: actor.actor.actorId,
    })
    return createApiResponse({ ok: true })
  })
}
