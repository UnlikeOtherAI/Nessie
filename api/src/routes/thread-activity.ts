import type { ShellRead } from './shell-read.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { ListThreadActivityQuerySchema, ThreadActivityResponseSchema } from '../contracts/thread-activity.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listThreadActivity, ThreadActivityReadChangedError } from '../services/thread-activity.js'
import type { RouteDeps } from './types.js'

export const registerThreadActivityRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const readThreadActivity: ShellRead = async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const query = parseInput(ListThreadActivityQuerySchema, request.query ?? {}, reply)
    if (!query) return reply
    const { unread, ...pagination } = query
    try {
      const result = await listThreadActivity(deps.prisma, {
        sourceActor: actorContext,
        personDisplays: deps.personDisplays,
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
    } catch (error) {
      if (error instanceof ThreadActivityReadChangedError) return sendApiError(reply, 409, 'CONFLICT', 'Conflict')
      throw error
    }
  }
  app.get('/api/threads/activity', readThreadActivity)
  return { readThreadActivity }
}
