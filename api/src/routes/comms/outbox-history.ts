import type { AuthorizedActionContext } from '@nessie/schemas'
import type { OutboxScope } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../../lib/api.js'
import { OutboxVersionNumberSchema, readOutboxVersion, readOutboxVersions } from '../../services/comms/outbox-history.js'
import type { RouteDeps } from '../types.js'

const root = '/api/v1/comms/outbox/items/:id/versions'
const version = z.coerce.number().pipe(OutboxVersionNumberSchema)
const itemParams = z.object({ id: z.string().uuid() }).strict()

export function registerOutboxHistory(app: FastifyInstance, deps: RouteDeps,
  actorFor: (request: FastifyRequest, reply: FastifyReply) => AuthorizedActionContext | null,
  scopeFor: (actor: AuthorizedActionContext, reply: FastifyReply) => Promise<OutboxScope | null>,
  fail: (reply: FastifyReply, error: unknown) => FastifyReply) {
  app.get(root, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(itemParams, request.params, reply, 'params')
    const query = params && parseInput(z.object({ before: version.optional() }).strict(), request.query ?? {}, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply)
    if (!actor || !scope || !params || !query) return reply
    try { return createApiResponse(await readOutboxVersions(deps, actor, scope, params.id, query.before)) }
    catch (error) { return fail(reply, error) }
  })

  app.get(root + '/:version', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(itemParams.extend({ version }), request.params, reply, 'params')
    const scope = actor && params && await scopeFor(actor, reply)
    if (!actor || !scope || !params) return reply
    try { return createApiResponse(await readOutboxVersion(deps, actor, scope, params.id, params.version)) }
    catch (error) { return fail(reply, error) }
  })
}
