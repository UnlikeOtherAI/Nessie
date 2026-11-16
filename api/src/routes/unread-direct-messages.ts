import { shellSingleRead, ShellReadRefusal, type ShellRead } from './shell-operation.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { UnreadDirectMessagesResponseSchema } from '@nessie/schemas'

import { createApiResponse } from '../lib/api.js'
import { listUnreadDirectMessages } from '../services/unread-direct-messages.js'
import type { RouteDeps } from './types.js'

export const registerUnreadDirectMessageRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const readUnreadDirectMessages: ShellRead = async ({ actor: actorContext }) => {

    const items = await listUnreadDirectMessages(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    return UnreadDirectMessagesResponseSchema.parse({ items })
  }
  app.get('/api/direct-messages/unread', shellSingleRead(deps, readUnreadDirectMessages))
  return { readUnreadDirectMessages }
}
