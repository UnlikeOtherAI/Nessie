import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { EntitySearchCursorError, searchEntities } from '@nessie/retrieval'
import { attributionFromActorContext, openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import { EntitySearchQuerySchema, EntitySearchResponseSchema } from '@nessie/schemas'

import { MessageSearchQuerySchema, MessageSearchResultSchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { personSearchGenerators } from '../services/entity-search-generators.js'
import { searchMessages } from '../services/message-search.js'
import { getQueryEmbedding } from '../services/search-query-embedding.js'
import type { RouteDeps } from './types.js'

export const registerSearchRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps

  const runSearch = async (
    request: FastifyRequest,
    reply: FastifyReply,
    channelId?: string,
  ) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const query = parseInput(MessageSearchQuerySchema, request.query ?? {}, reply)
    if (!query) {
      return reply
    }

    const mode = query.mode ?? 'fulltext'
    const queryEmbedding = mode === 'semantic'
      ? await getQueryEmbedding(
          deps.sharedModelClient,
          query.query,
          attributionFromActorContext(actorContext, {
            systemComponent: 'global-search',
          }),
        )
      : null
    const results = await searchMessages(prisma, {
      sourceActor: actorContext,
      after: query.after,
      before: query.before,
      channelId: channelId ?? query.channelId,
      limit: query.limit,
      mode,
      embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
      queryEmbedding,
      organizationId: actorContext.tenant.organizationId,
      query: query.query,
      senderId: query.senderId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })

    return createApiResponse(MessageSearchResultSchema.array().parse(results))
  }

  app.get('/api/messages/search', async (request, reply) => runSearch(request, reply))

  // The one search a person's search box asks (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md):
  // every offered kind's admitted cards in one read, with coverage per kind.
  const searchCursor = {
    keyPurpose: 'nessie.entity-search-cursor.v1\0',
    prefix: 'esc1.',
    secret: deps.authSecret,
  }
  app.get('/api/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const query = parseInput(EntitySearchQuerySchema, request.query ?? {}, reply)
    if (!query) return reply

    try {
      const result = await searchEntities({
        viewer: {
          organizationId: actorContext.tenant.organizationId,
          teamId: selectedTeamIdOf(actorContext.tenant),
          userId: actorContext.actor.actorId,
        },
        request: query,
        generators: await personSearchGenerators(prisma, actorContext, deps),
        embedQuery: (text) => getQueryEmbedding(deps.sharedModelClient, text,
          attributionFromActorContext(actorContext, { systemComponent: 'global-search' })),
        embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
        continuation: {
          seal: (payload) => sealOpaqueCursor(searchCursor, payload),
          open: (token) => openOpaqueCursor(searchCursor, token),
        },
      })
      return createApiResponse(EntitySearchResponseSchema.parse({
        ...result,
        hits: result.hits.map(({ card, passage, exact }) => ({ card, passage, exact })),
      }))
    } catch (error) {
      if (error instanceof EntitySearchCursorError) {
        sendApiError(reply, 400, 'SEARCH_CURSOR_INVALID', 'Invalid search cursor', 'query')
        return reply
      }
      throw error
    }
  })

  app.get('/api/channels/:channelId/messages/search', async (request, reply) => {
    const { channelId } = request.params as { channelId: string }
    return runSearch(request, reply, channelId)
  })
}
