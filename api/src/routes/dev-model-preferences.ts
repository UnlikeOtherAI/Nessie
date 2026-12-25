import {
  compileDevModelPreferencesPrompt,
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

/** The compiler's catalog: the response's own catalogModels, or built from the available models. */
const catalogForCompiler = (view: Awaited<ReturnType<typeof readDevModelPreferences>>) =>
  view.catalogModels && Object.keys(view.catalogModels).length > 0
    ? view.catalogModels
    : Object.fromEntries(view.availableModels.map((model) => [model.slug, {
      slug: model.slug,
      displayName: model.displayName,
      vendor: model.vendor,
      kind: model.kind,
      efforts: model.efforts,
      lastSeenAt: model.lastSeenAt,
      ...(model.where ? { where: model.where } : {}),
    }]))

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
      const compiled = compileDevModelPreferencesPrompt(body.rows, catalogForCompiler(view))
      reply.header('Cache-Control', 'no-store')
      return createApiResponse({ prompt: compiled.prompt })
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
