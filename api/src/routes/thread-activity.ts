import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { ListThreadActivityQuerySchema, ThreadActivityResponseSchema, ThreadActivitySummarySchema } from '../contracts/thread-activity.js'
import { createApiResponse, parseInput } from '../lib/api.js'
import { listThreadActivity, summarizeThreadActivity } from '../services/thread-activity.js'
import type { RouteDeps } from './types.js'

export const registerThreadActivityRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/threads/activity/summary', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    return createApiResponse(ThreadActivitySummarySchema.parse(await summarizeThreadActivity(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })))
  })
  app.get('/api/threads/activity', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const query = parseInput(ListThreadActivityQuerySchema, request.query ?? {}, reply)
    if (!query) return reply
    const { unread, ...pagination } = query
    const result = await listThreadActivity(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
      ...pagination,
      unreadOnly: unread === 'true' || unread === '1',
    })
    return createApiResponse(ThreadActivityResponseSchema.parse({
      ...result.data,
      hasMore: result.meta.hasMore,
      nextCursor: result.meta.nextCursor ?? undefined,
    }), result.meta)
  })
}
