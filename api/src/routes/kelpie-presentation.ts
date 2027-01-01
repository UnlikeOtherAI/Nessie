import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { KelpieError, resolveKelpieOwner, pendingKelpiePresentations, completeKelpiePresentation } from '@nessie/runtime/kelpie'
import { KelpiePresentationResultSchema } from '@nessie/schemas'
import { createApiResponse, isReplyAnswered, parseInput, sendApiError } from '../lib/api.js'
import { findThreadForUser } from '../services/message-read-state.js'
import type { RouteDeps } from './types.js'

const Query = z.object({ threadId: z.string().uuid(), clientId: z.string().uuid() }).strict()

export const registerKelpiePresentationRoutes = (app: FastifyInstance, deps: RouteDeps,
  accessDeps: ResolveLiveEntitlementsDeps = { assuranceResolver: deps.uoaAssuranceResolver }): void => {
  const scopeFor = async (request: Parameters<RouteDeps['requireActorContext']>[0],
    reply: Parameters<RouteDeps['requireActorContext']>[1]) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return null
    const query = parseInput(Query, request.query, reply)
    if (!query) return null
    if (actor.actor.actorType !== 'user') {
      sendApiError(reply, 403, 'BROWSER_PERSON_REQUIRED', 'Browser requires the requesting person.'); return null
    }
    const teamId = selectedTeamIdOf(actor.tenant)
    const thread = await findThreadForUser(
      deps.prisma, query.threadId, actor.actor.actorId, actor.tenant.organizationId,
      teamId, actor.actionContext.uoaIdentity, actor.actionContext.uoaTeamRoles, actor)
    if (!thread || !teamId) { sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found'); return null }
    const owner = await resolveKelpieOwner(deps.prisma, actor, accessDeps)
    return { owner, requesterUserId: actor.actor.actorId,
      organizationId: actor.tenant.organizationId, teamId, ...query }
  }
  const respond = async (reply: Parameters<RouteDeps['requireActorContext']>[1], action: () => Promise<unknown>) => {
    reply.header('Cache-Control', 'private, no-store')
    try {
      const value = await action()
      return isReplyAnswered(reply) ? reply : reply.send(createApiResponse(value))
    } catch (error) {
      if (!(error instanceof KelpieError)) throw error
      sendApiError(reply, error.statusCode, error.code, error.message); return reply
    }
  }
  app.get('/api/v1/integrations/kelpie/presentations', async (request, reply) => respond(reply, async () => {
    const scope = await scopeFor(request, reply)
    if (!scope) return undefined
    return { requests: await pendingKelpiePresentations(deps.prisma, scope) }
  }))
  app.post('/api/v1/integrations/kelpie/presentations/:id', async (request, reply) => respond(reply, async () => {
    const id = parseInput(z.object({ id: z.string().uuid() }), request.params, reply)?.id
    const body = parseInput(KelpiePresentationResultSchema, request.body, reply)
    if (!id || !body) return undefined
    const scope = await scopeFor(request, reply)
    if (!scope) return undefined
    if (scope.clientId !== body.clientId) {
      sendApiError(reply, 409, 'BROWSER_CLIENT_CHANGED', 'Browser request belongs to another device.'); return undefined
    }
    return { acknowledged: await completeKelpiePresentation(deps.prisma, scope, id,
      body.status === 'ready' ? body.installationId : null) }
  }))
}
