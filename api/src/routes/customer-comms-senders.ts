import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import { COMMS_SENDER_ACTIVITY_BATCH_SIZE, CommsSenderRequestSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { CommsSenderQuerySchema, readCommsSender, CommsSenderReadError } from '../services/comms/sender-reader.js'
import { CommsSenderRequestError } from '../services/comms/sender-request.js'
import { prepareCommsSenderRequest } from '../services/comms/sender-prepare.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { readableThreadIds } from '../services/thread-read-access.js'
import { loadCommsSenderScope } from '../services/comms/sender-scope.js'
import { readThreadMessagePage } from './thread-message-read.js'
import type { RouteDeps } from './types.js'
const Params = z.object({ id: z.string().uuid() }).strict()
const Query = CommsSenderQuerySchema
const ActivityQuery = Query.omit({ before: true }).extend({
  threadIds: z.string().transform(value => value.split(',')).pipe(
    z.array(z.string().uuid()).min(1).max(COMMS_SENDER_ACTIVITY_BATCH_SIZE)
      .refine(ids => new Set(ids).size === ids.length),
  ),
})

export const registerCustomerCommsSenderRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/v1/comms/conversations/:id/sender', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(Query, request.query, reply, 'query')
    if (!params || !query) return reply
    try {
      const result = await readCommsSender(deps.prisma, actor, { ...query, anchorId: params.id })
      return result ? createApiResponse(result) : sendApiError(reply, 404, 'NOT_FOUND', 'Sender not found')
    } catch (error) {
      if (error instanceof CommsSenderReadError || error instanceof SyntaxError) {
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid sender cursor')
      }
      throw error
    }
  })
  app.get('/api/v1/comms/conversations/:id/sender/activity', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(ActivityQuery, request.query, reply, 'query')
    if (!params || !query) return reply
    reply.header('Cache-Control', 'private, no-store')
    const scope = await loadCommsSenderScope(
      deps.prisma, actor, params.id, query.identityId, query.endpointId, 'history',
    )
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Sender not found')
    // Being part of this sender's email history never grants access to the
    // corresponding activity room. Missing and refused threads are omitted.
    const sources = await deps.prisma.commsConversation.findMany({
      where: { ...scope.where, agentThreadId: { in: query.threadIds } },
      select: { agentThreadId: true },
    })
    const ids = await readableThreadIds(deps.prisma, {
      userId: actor.actor.actorId, organizationId: actor.tenant.organizationId,
      teamId: selectedTeamIdOf(actor.tenant), sourceActor: actor, uoaIdentity: actor.actionContext.uoaIdentity,
    }, sources.flatMap(row => row.agentThreadId ? [row.agentThreadId] : []))
    const results = await Promise.allSettled(ids.map(async threadId => ({
      threadId, page: await readThreadMessagePage(deps, actor, request.authenticatedWith === 'session', threadId),
    })))
    // A failed projection is retried only by its own observer. If the
    // service is down, let the normal error handler report the failure.
    const pages = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
    const failure = results.find(result => result.status === 'rejected')
    if (!pages.length && failure?.status === 'rejected') throw failure.reason
    if (failure) request.log.warn({ missing: results.length - pages.length }, 'Partial sender activity page')
    return createApiResponse({ pages })
  })
  app.post('/api/v1/comms/conversations/:id/sender/request', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(Query.omit({ before: true, endpointId: true }), request.query, reply, 'query')
    const input = parseInput(CommsSenderRequestSchema, request.body, reply)
    if (!params || !query || !input) return reply
    try {
      const sent = await prepareCommsSenderRequest(deps, request.log)(actor, params.id, query.identityId, input)
      return sent ? createApiResponse(sent) : sendApiError(reply, 404, 'NOT_FOUND', 'Sender not found')
    } catch (error) {
      if (error instanceof CommsSenderRequestError) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })
}
