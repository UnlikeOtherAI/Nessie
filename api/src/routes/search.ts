import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { attributionFromActorContext } from '@nessie/runtime'

import { MessageSearchQuerySchema, MessageSearchResultSchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput } from '../lib/api.js'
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

  app.get('/api/channels/:channelId/messages/search', async (request, reply) => {
    const { channelId } = request.params as { channelId: string }
    return runSearch(request, reply, channelId)
  })
}
