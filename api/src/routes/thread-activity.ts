import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import {
  ListThreadActivityQuerySchema, ThreadActivityResponseSchema, ThreadActivitySummarySchema,
} from '../contracts/thread-activity.js'
import { createApiResponse, parseInput, parseOutput } from '../lib/api.js'
import { listThreadActivity, summarizeThreadActivity } from '../services/thread-activity.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import type { MessageDisclosureReadAuthority } from '../services/message-disclosure-read-model.js'
import type { RouteDeps } from './types.js'

type ThreadActivityRouteDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireUserActor'>
  & Pick<MessageDisclosureReadAuthority, 'uoaEntitlementsDeps'>

export const registerThreadActivityRoutes = (app: FastifyInstance, deps: ThreadActivityRouteDeps): void => {
  app.get('/api/threads/activity/summary', { config: { reuseUoaRead: true } }, async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    return createApiResponse(parseOutput(ThreadActivitySummarySchema, await summarizeThreadActivity(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      uoaReadScope: requestUoaReadOf(actorContext), uoaEntitlementsDeps: deps.uoaEntitlementsDeps,
      userId: actorContext.actor.actorId,
    })))
  })
  app.get('/api/threads/activity', { config: { reuseUoaRead: true } }, async (request, reply) => {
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
      uoaReadScope: requestUoaReadOf(actorContext), uoaEntitlementsDeps: deps.uoaEntitlementsDeps,
      userId: actorContext.actor.actorId,
      ...pagination,
      unreadOnly: unread === 'true' || unread === '1',
    })
    return createApiResponse(parseOutput(ThreadActivityResponseSchema, {
      ...result.data,
      hasMore: result.meta.hasMore,
      nextCursor: result.meta.nextCursor ?? undefined,
    }), result.meta)
  })
}
