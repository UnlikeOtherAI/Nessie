import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AppCurationWriteSchema, AppCurationRevisionParamsSchema } from '@nessie/schemas'
import { AppCurationError, applyAppCuration, getAppCuration, saveAppCuration } from '@nessie/mcp-manage'
import { CatalogContentReviewError } from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

type AppCurationRouteDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireSuperAdmin'>
const AppParams = z.object({ appId: z.string().uuid() }).strict()
const ApplyBody = z.object({ revision: z.number().int().min(0) }).strict()

/** Editing is an existing app's overlay, with an installation-superuser-only API subtree. */
export const registerAppCurationRoutes = (app: FastifyInstance, deps: AppCurationRouteDeps): void => {
  void app.register(async (scoped) => {
    scoped.addHook('preHandler', async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor) return reply
      if (!await deps.requireSuperAdmin(actor, reply)) return reply
    })
    const attempt = async (
      reply: Parameters<typeof deps.requireActorContext>[1], operation: () => Promise<unknown>,
    ) => {
      try { return createApiResponse(await operation()) } catch (error) {
        if (error instanceof AppCurationError || error instanceof CatalogContentReviewError) {
          return sendApiError(reply, error.status, error.status === 409 ? 'CONFLICT' : 'APP_CURATION_ERROR', error.message)
        }
        throw error
      }
    }
    scoped.get('/api/v1/integrations/apps/:appId/curation', async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      const params = parseInput(AppParams, request.params, reply, 'params')
      if (!params || !actor) return reply
      return attempt(reply, () => getAppCuration(deps.prisma, actor, params.appId))
    })
    for (const check of [false, true]) {
      scoped.post(`/api/v1/integrations/apps/:appId/curation${check ? '/check' : ''}`, async (request, reply) => {
        const actor = deps.requireActorContext(request, reply)
        const params = parseInput(AppParams, request.params, reply, 'params')
        const body = parseInput(AppCurationWriteSchema, request.body, reply)
        if (!params || !body || !actor) return reply
        return attempt(reply, () => saveAppCuration(deps.prisma, actor, params.appId, body, check))
      })
    }
    scoped.post('/api/v1/integrations/apps/:appId/curation/:revisionId/apply', async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      const params = parseInput(AppCurationRevisionParamsSchema, request.params, reply, 'params')
      const body = parseInput(ApplyBody, request.body, reply)
      if (!params || !body || !actor) return reply
      return attempt(reply, () => applyAppCuration(deps.prisma, actor, params.appId, params.revisionId, body.revision))
    })
  })
}
