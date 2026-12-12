import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { PersonalConnectionModelError, selectPersonalConnectionModel } from '../services/personal-connection-model.js'
import type { RouteDeps } from './types.js'

const Body = z.object({ expectedRevision: z.number().int().nonnegative(),
  modelName: z.string().trim().min(1).max(200), manifestDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict()

export const registerPersonalConnectionModelRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.put('/api/v1/inference/local/hosts/:hostId/chatgpt-model', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ hostId: z.string().uuid() }), request.params, reply, 'params')
    const body = parseInput(Body, request.body, reply)
    if (!params || !body) return reply
    const teamId = selectedTeamIdOf(actor.tenant)
    if (!teamId) { sendApiError(reply, 404, 'NOT_FOUND', 'ChatGPT connection not found.'); return reply }
    try {
      const choice = await selectPersonalConnectionModel(deps.prisma, { ...params, ...body, teamId,
        organizationId: actor.tenant.organizationId, editorUserId: actor.actor.actorId,
        editorUoaIdentity: actor.actionContext.uoaIdentity, config: deps.config },
      { humanAuthority: deps.humanAuthority })
      reply.header('Cache-Control', 'no-store')
      return createApiResponse({ revision: choice.revision, modelName: choice.modelName,
        displayName: choice.displayName,
        manifestDigest: choice.manifestDigest })
    } catch (error) {
      if (!(error instanceof PersonalConnectionModelError)) throw error
      sendApiError(reply, error.code === 'NOT_FOUND' ? 404 : error.code === 'AUTHORITY_UNAVAILABLE' ? 503
        : error.code === 'POLICY_DENIED' ? 403 : 409, error.code, error.message)
      return reply
    }
  })
}
