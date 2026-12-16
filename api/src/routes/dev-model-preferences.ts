import { DevModelPreferencesUpdateBodySchema } from '@nessie/schemas/dev-model-preferences'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  DevModelPreferencesError,
  readDevModelPreferences,
  writeDevModelPreferences,
} from '../services/dev-model-preferences.js'
import type { RouteDeps } from './types.js'

export function registerDevModelPreferencesRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const serviceDeps = {
    prisma: deps.prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    uoaAssuranceResolver: deps.uoaAssuranceResolver,
  }

  app.get('/api/v1/executors/dev/model-preferences', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    try {
      const view = await readDevModelPreferences(serviceDeps, actor)
      reply.header('Cache-Control', 'no-store')
      return createApiResponse(view)
    } catch (error) {
      if (error instanceof DevModelPreferencesError) {
        return sendApiError(reply, error.status, error.code, error.message)
      }
      throw error
    }
  })

  app.put('/api/v1/executors/dev/model-preferences', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(DevModelPreferencesUpdateBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const view = await writeDevModelPreferences(serviceDeps, actor, body)
      reply.header('Cache-Control', 'no-store')
      return createApiResponse(view)
    } catch (error) {
      if (error instanceof DevModelPreferencesError) {
        reply.header('Cache-Control', 'no-store')
        if (error.code === 'CONFLICT' && error.current) {
          return reply.status(409).send({
            data: null,
            error: { code: error.code, message: error.message, current: error.current },
            meta: null,
          })
        }
        return sendApiError(reply, error.status, error.code, error.message)
      }
      throw error
    }
  })
}
