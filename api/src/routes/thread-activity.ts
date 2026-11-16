import { shellSingleRead, ShellReadRefusal, type ShellRead } from './shell-operation.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { ListThreadActivityQuerySchema, ThreadActivityResponseSchema } from '../contracts/thread-activity.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listThreadActivity, ThreadActivityReadChangedError } from '../services/thread-activity.js'
import type { RouteDeps } from './types.js'

export const registerThreadActivityRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const readThreadActivity: ShellRead = async ({ actor: actorContext, input }) => {
    const query = ListThreadActivityQuerySchema.parse(input ?? {})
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
      return ThreadActivityResponseSchema.parse({
        ...result.data,
        hasMore: result.meta.hasMore,
        nextCursor: result.meta.nextCursor ?? undefined,
      })
    } catch (error) {
      if (error instanceof ThreadActivityReadChangedError) throw new ShellReadRefusal({ status: 409, code: 'CONFLICT', message: 'Conflict' })
      throw error
    }
  }
  app.get('/api/threads/activity', shellSingleRead(deps, readThreadActivity))
  return { readThreadActivity }
}
