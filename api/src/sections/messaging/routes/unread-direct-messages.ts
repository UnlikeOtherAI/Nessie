import type { FastifyInstance } from 'fastify'
import { UnreadDirectMessagesResponseSchema } from '@nessie/schemas'

import { createApiResponse } from '../../../platform/http.js'
import { listUnreadDirectMessages } from '../services/unread-direct-messages.js'
import type { MessagingSectionDeps } from '../deps.js'

export const registerUnreadDirectMessageRoutes = (
  app: FastifyInstance,
  deps: MessagingSectionDeps,
): void => {
  app.get('/direct-messages/unread', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply

    const items = await listUnreadDirectMessages(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(UnreadDirectMessagesResponseSchema.parse({ items }))
  })
}
