import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { setLocalInferenceResourceCapacity } from '../services/local-inference-resource.js'
import { mutateOwnedLocalInferenceHost } from '../services/local-inference-host-mutation.js'
import { LocalInferenceBindingError } from '../services/local-inference-bindings.js'
import type { RouteDeps } from './types.js'

export const registerLocalInferenceResourceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/local-inference/hosts/:hostId/capacity', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ hostId: z.string().uuid() }), request.params, reply, 'params')
    const body = parseInput(z.object({ capacity: z.number().int().min(1).max(16) }).strict(), request.body, reply)
    if (!params || !body) return reply
    let updated: boolean
    try {
      updated = await mutateOwnedLocalInferenceHost(deps.prisma, actor, params.hostId, deps.humanAuthority,
        tx => setLocalInferenceResourceCapacity(tx, {
          capacity: body.capacity, custodianUserId: actor.actor.actorId,
          hostId: params.hostId, organizationId: actor.tenant.organizationId,
        }))
    } catch (error) {
      if (!(error instanceof LocalInferenceBindingError)) throw error
      sendApiError(reply, error.code === 'ENTITLEMENT_UNAVAILABLE' ? 503 : 404, error.code, error.message)
      return reply
    }
    if (!updated) {
      sendApiError(reply, 404, 'NOT_FOUND', 'An enrolled local resource owned by you was not found.')
      return reply
    }
    return createApiResponse({ ok: true })
  })
}
