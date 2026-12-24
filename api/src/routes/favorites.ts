import { resolveOriginalActorEntitlements } from '@nessie/runtime'
import { listSelectedTeamPeople } from '../services/selected-team-people.js'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'

import type { FastifyInstance } from 'fastify'

import { FavoriteRecordSchema, FavoriteTargetParamsSchema } from '../contracts/favorites.js'
import { acknowledge, createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  FavoriteServiceError,
  listFavorites,
  setFavorite,
  unsetFavorite,
} from '../services/favorites.js'
import { publishUserDirectoryChange } from '../realtime/publish-invalidation.js'
import type { RouteDeps } from './types.js'

export const registerFavoriteRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  const ownerFor = async (actor: AuthorizedActionContext) => {
    const organizationId = actor.tenant.organizationId
    const teamId = selectedTeamIdOf(actor.tenant)
    const identity = actor.actionContext.uoaIdentity
    const entitlements = identity ? await resolveOriginalActorEntitlements(prisma, actor) : undefined
    if (identity && (entitlements?.kind !== 'uoa' || !entitlements.teamIds.includes(teamId))) return null
    return {
      organizationId, teamId, userId: actor.actor.actorId, includeAllOrgChannels: isAdminActor(actor),
      uoaMembershipVerified: entitlements?.kind === 'uoa',
      eligiblePeople: async () => new Set((await listSelectedTeamPeople(prisma, {
        organizationId, teamId, identity,
      }, deps.uoaIdentityDirectory)).map(person => String(person.id))),
    }
  }

  app.get('/api/v1/messaging/favorites', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const owner = await ownerFor(actorContext)
    if (!owner) return sendApiError(reply, 403, 'FORBIDDEN', 'Team access required')
    const favorites = await listFavorites(prisma, owner)
    return createApiResponse(FavoriteRecordSchema.array().parse(favorites))
  })

  app.put('/api/v1/messaging/favorites/:targetType/:targetId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const owner = await ownerFor(actorContext)
    if (!owner) return sendApiError(reply, 403, 'FORBIDDEN', 'Team access required')
    const params = parseInput(FavoriteTargetParamsSchema, request.params, reply, 'params')
    if (!params) return reply

    try {
      const favorite = await setFavorite(prisma, {
        ...owner,
        targetId: params.targetId,
        targetType: params.targetType,
      })
      publishUserDirectoryChange(deps.realtimeHub, actorContext, { kind: 'favorite', id: params.targetId })
      return createApiResponse(FavoriteRecordSchema.parse(favorite))
    } catch (error) {
      if (error instanceof FavoriteServiceError) {
        sendApiError(reply, error.httpStatus, error.code, error.message)
        return reply
      }
      throw error
    }
  })

  app.delete('/api/v1/messaging/favorites/:targetType/:targetId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const owner = await ownerFor(actorContext)
    if (!owner) return sendApiError(reply, 403, 'FORBIDDEN', 'Team access required')
    const params = parseInput(FavoriteTargetParamsSchema, request.params, reply, 'params')
    if (!params) return reply

    await unsetFavorite(prisma, {
      ...owner,
      targetId: params.targetId,
      targetType: params.targetType,
    })
    publishUserDirectoryChange(deps.realtimeHub, actorContext, { kind: 'favorite', id: params.targetId })
    return acknowledge()
  })
}
