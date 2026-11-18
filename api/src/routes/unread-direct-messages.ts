import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { UnreadDirectMessagesResponseSchema } from '@nessie/schemas'

import { createApiResponse } from '../lib/api.js'
import {
  listUnreadChannelMessages, listUnreadDirectMessages, UnreadMessagesResponseSchema,
} from '../services/unread-direct-messages.js'
import type { RouteDeps } from './types.js'

export const registerUnreadDirectMessageRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/channels/unread', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply

    const items = await listUnreadChannelMessages(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(UnreadMessagesResponseSchema.parse({ items }))
  })

  app.get('/api/direct-messages/unread', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply

    const items = await listUnreadDirectMessages(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(UnreadDirectMessagesResponseSchema.parse({ items }))
  })
}
