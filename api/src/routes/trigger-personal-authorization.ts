import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { setPersonalAutomationAuthorization } from '../services/personal-automation-authorization.js'
import { PersonalAutomationAuthorizationError } from '../services/personal-automation-source.js'
import { personalAutomationAuthorizationStatus } from '../services/personal-automation-status.js'
import type { RouteDeps } from './types.js'

const params = z.object({ triggerId: z.string().uuid() })
const body = z.object({ authorize: z.boolean(), expectedRevision: z.number().int().nonnegative() }).strict()

/** Existing per-trigger owning surface supplies an explicit owner action; no new standalone screen. */
export const registerTriggerPersonalAuthorizationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/v1/workflows/triggers/:triggerId/personal-inference-authorization', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const path = parseInput(params, request.params, reply)
    if (!path) return reply
    return createApiResponse(await personalAutomationAuthorizationStatus(deps.prisma, { ...path,
      config: deps.config, humanAuthority: deps.humanAuthority,
      organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
      ownerUserId: actor.actor.actorId }))
  })
  app.post('/api/v1/workflows/triggers/:triggerId/personal-inference-authorization', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const input = parseInput(body, request.body, reply), path = parseInput(params, request.params, reply)
    if (!input || !path) return reply
    try {
      const result = await setPersonalAutomationAuthorization(deps.prisma, { ...input, ...path,
        config: deps.config, humanAuthority: deps.humanAuthority,
        organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
        ownerUserId: actor.actor.actorId })
      return reply.send(createApiResponse({ revision: result.revision, authorized: result.authorized }))
    } catch (error) {
      if (!(error instanceof PersonalAutomationAuthorizationError)) throw error
      sendApiError(reply, 409, 'PERSONAL_AUTOMATION_AUTHORITY_UNAVAILABLE',
        'This automation needs your private source, current local background consent and exact authorization revision.')
      return reply
    }
  })
}
