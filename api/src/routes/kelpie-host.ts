import { registerKelpiePresentationRoutes } from './kelpie-presentation.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { KelpieError } from '@nessie/runtime/kelpie'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createKelpieHostSession } from '../services/kelpie-host-session.js'
import type { RouteDeps } from './types.js'

/** The trusted native host asks through the person's existing Nessie session. */
export const registerKelpieHostRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerKelpiePresentationRoutes(app, deps)
  app.post('/api/kelpie/session', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!parseInput(z.object({}).strict(), request.body, reply, 'body')) return reply
    try {
      return createApiResponse(await createKelpieHostSession(actor.actionContext.uoaIdentity,
        { assuranceResolver: deps.uoaAssuranceResolver }))
    } catch (error) {
      if (!(error instanceof KelpieError)) throw error
      sendApiError(reply, error.statusCode, error.code, error.message)
      return reply
    }
  })
}
