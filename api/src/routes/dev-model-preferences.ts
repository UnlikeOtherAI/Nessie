import { previewDevModels } from '../services/dev-model-preview.js'
import {
  DevModelPreferencesPreviewBodySchema,
  DevModelPreferencesUpdateBodySchema,
} from '@nessie/schemas/dev-model-preferences'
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

  // Read-only: the same access as the GET, the same compiler as the response's own compiled
  // prompt, over rows a person has not saved yet — one prompt everywhere, never a native copy.
  app.post('/api/v1/executors/dev/model-preferences/preview', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(DevModelPreferencesPreviewBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const view = await readDevModelPreferences(serviceDeps, actor, { persistCatalog: false })
      reply.header('Cache-Control', 'no-store')
      return createApiResponse(previewDevModels(view, body))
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
        if ((error.code === 'CONFLICT' || error.code === 'STORAGE_CORRUPT') && error.current) {
          return sendApiError(reply, error.status, error.code, error.message, undefined, { current: error.current })
        }
        return sendApiError(reply, error.status, error.code, error.message)
      }
      throw error
    }
  })
}
