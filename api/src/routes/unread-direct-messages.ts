import { parseOutput } from '../lib/api.js'
import { shellSingleRead, type ShellReadContext, type ShellRead } from './shell-operation.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { UnreadDirectMessagesResponseSchema } from '@nessie/schemas'

import { listUnreadDirectMessages } from '../services/unread-direct-messages.js'
import type { RouteDeps } from './types.js'

export const registerUnreadDirectMessageRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const readUnreadDirectMessages: ShellRead = read => readUnreadDirectMessageDirectory(deps, read)
  app.get('/api/direct-messages/unread', shellSingleRead(deps, readUnreadDirectMessages, true))
  return { readUnreadDirectMessages }
}

export const readUnreadDirectMessageDirectory = async (deps: RouteDeps, { actor: actorContext }: ShellReadContext) => {

    const items = await listUnreadDirectMessages(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    return parseOutput(UnreadDirectMessagesResponseSchema, { items })
  }
