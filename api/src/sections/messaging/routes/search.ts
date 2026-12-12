import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { attributionFromActorContext } from '@nessie/runtime'
import { z } from 'zod'

import { MessageSearchQuerySchema, MessageSearchResultSchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput, parseRequest } from '../../../platform/http.js'
import { searchMessages } from '../services/message-search.js'
import { getQueryEmbedding } from '../../../platform/search-embedding.js'
import type { MessagingSectionDeps } from '../deps.js'

const ChannelIdParamsSchema = z.object({ channelId: z.string().min(1) })

export const registerSearchRoutes = (app: FastifyInstance, deps: MessagingSectionDeps): void => {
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
      userId: actorContext.actor.actorId,
    })

    return createApiResponse(MessageSearchResultSchema.array().parse(results))
  }

  app.get('/messages/search', async (request, reply) => runSearch(request, reply))

  app.get('/channels/:channelId/messages/search', async (request, reply) => {
    const parsed = parseRequest({ params: ChannelIdParamsSchema }, request, reply)
    if (!parsed) return reply
    return runSearch(request, reply, parsed.params.channelId)
  })
}
