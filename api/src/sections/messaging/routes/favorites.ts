import type { FastifyInstance } from 'fastify'

import { FavoriteRecordSchema, FavoriteTargetParamsSchema } from '../contracts/favorites.js'
import { createApiResponse, parseInput, sendAck, sendApiError } from '../../../platform/http.js'
import {
  FavoriteServiceError,
  listFavorites,
  setFavorite,
  unsetFavorite,
} from '../services/favorites.js'
import type { MessagingSectionDeps } from '../deps.js'

export const registerFavoriteRoutes = (app: FastifyInstance, deps: MessagingSectionDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.get('/favorites', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const favorites = await listFavorites(prisma, {
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(FavoriteRecordSchema.array().parse(favorites))
  })

  app.put('/favorites/:targetType/:targetId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(FavoriteTargetParamsSchema, request.params, reply, 'params')
    if (!params) return reply

    try {
      const favorite = await setFavorite(prisma, {
        includeAllOrgChannels: actorContext.actor.roles?.includes('owner') ?? false,
        organizationId: actorContext.tenant.organizationId,
        targetId: params.targetId,
        targetType: params.targetType,
        userId: actorContext.actor.actorId,
      })
      return createApiResponse(FavoriteRecordSchema.parse(favorite))
    } catch (error) {
      if (error instanceof FavoriteServiceError) {
        sendApiError(reply, error.httpStatus, error.code, error.message)
        return reply
      }
      throw error
    }
  })

  app.delete('/favorites/:targetType/:targetId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(FavoriteTargetParamsSchema, request.params, reply, 'params')
    if (!params) return reply

    await unsetFavorite(prisma, {
      includeAllOrgChannels: actorContext.actor.roles?.includes('owner') ?? false,
      organizationId: actorContext.tenant.organizationId,
      targetId: params.targetId,
      targetType: params.targetType,
      userId: actorContext.actor.actorId,
    })
    return sendAck(reply)
  })
}
