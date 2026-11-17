import { createApiResponse, parseOutput } from '../lib/api.js'
import { shellReadContext, ShellReadRefusal, type ShellReadContext, type ShellRead } from './shell-operation.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { ListThreadActivityQuerySchema, ThreadActivityResponseSchema } from '../contracts/thread-activity.js'
import { listThreadActivity, ThreadActivityReadChangedError } from '../services/thread-activity.js'
import type { RouteDeps } from './types.js'

export const registerThreadActivityRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const readThreadActivityPage = async ({ actor: actorContext, input }: ShellReadContext) => {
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
      return { data: parseOutput(ThreadActivityResponseSchema, {
        ...result.data,
        hasMore: result.meta.hasMore,
        nextCursor: result.meta.nextCursor ?? undefined,
      }), meta: result.meta }
    } catch (error) {
      if (error instanceof ThreadActivityReadChangedError) throw new ShellReadRefusal({ status: 409, code: 'CONFLICT', message: 'Conflict' })
      throw error
    }
  }
  const readThreadActivity: ShellRead = async read => (await readThreadActivityPage(read)).data
  app.get('/api/threads/activity', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const result = await readThreadActivityPage(shellReadContext(actor, request, request.query))
    return createApiResponse(result.data, result.meta)
  })
  return { readThreadActivity }
}
