import type { ShellRead } from './shell-read.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { UnreadDirectMessagesResponseSchema } from '@nessie/schemas'

import { createApiResponse } from '../lib/api.js'
import { listUnreadDirectMessages } from '../services/unread-direct-messages.js'
import type { RouteDeps } from './types.js'

export const registerUnreadDirectMessageRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const readUnreadDirectMessages: ShellRead = async (request, reply) => {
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
  }
  app.get('/api/direct-messages/unread', readUnreadDirectMessages)
  return { readUnreadDirectMessages }
}
