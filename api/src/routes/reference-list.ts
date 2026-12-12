import { selectedTeamIdOf } from '@nessie/db'
import { canUserReadDisclosureBasis } from '@nessie/runtime'
import { readReferenceList, StoredReferenceListSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { readReferenceRows } from '../services/reference-list.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ messageId: z.string().uuid() }).strict()
const Query = z.object({ item: z.string().min(1).max(200).optional() }).strict()

export const registerReferenceListRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  app.get('/api/messages/:messageId/reference-list', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(Query, request.query, reply, 'query')
    if (!query) return reply
    const missing = () => sendApiError(reply, 404, 'NOT_FOUND', 'List unavailable')
    const message = await deps.prisma.message.findFirst({
      where: { id: params.messageId, role: 'assistant', deletedAt: null, agentId: { not: null } },
      select: { metadata: true, threadId: true, agentId: true, referenceSources: true,
        basisScopes: { select: { scopeType: true, scopeId: true } },
        disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } } },
    })
    if (message?.referenceSources === null || message?.referenceSources === undefined) return missing()
    const marker = readReferenceList(message.metadata)
    const source = StoredReferenceListSchema.safeParse(message.referenceSources)
    if (!source.success || source.data.kind !== marker?.kind) return missing()
    const { organizationId } = actor.tenant
    const userId = actor.actor.actorId
    const uoaIdentity = actor.actionContext.uoaIdentity
    const thread = await findThreadForUser(deps.prisma, message.threadId, userId, organizationId,
      selectedTeamIdOf(actor.tenant), uoaIdentity, actor.actionContext.uoaTeamRoles, actor)
    if (!thread) return missing()
    if (message.basisScopes.length && !await canUserReadDisclosureBasis(deps.prisma, {
      basis: message.basisScopes, agentId: message.agentId, channelId: thread.channel.id,
      disclosureSources: message.disclosureSources, messageId: params.messageId, organizationId,
      sourceActor: actor, userId, uoaIdentity,
    })) return missing()
    try {
      const rows = await readReferenceRows(deps, actor, source.data, query.item)
      if (query.item) return rows.length ? createApiResponse(rows[0]) : missing()
      return createApiResponse(rows)
    } catch {
      // Provider errors can name a record or echo its fields. The chat gets a
      // retryable error without disclosing those details or claiming zero rows.
      return sendApiError(reply, 503, 'REFERENCE_LIST_UNAVAILABLE', 'List unavailable')
    }
  })
}
