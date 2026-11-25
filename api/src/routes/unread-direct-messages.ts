import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { UnreadDirectMessagesResponseSchema } from '@nessie/schemas'
import { z } from 'zod'

import { publishBulkRead } from './publish-bulk-read.js'
import { createApiResponse, parseInput } from '../lib/api.js'
import {
  listUnreadChannelMessages, listUnreadDirectMessages, markUnreadChannelMessagesRead, UnreadMessagesResponseSchema,
} from '../services/unread-direct-messages.js'
import type { RouteDeps } from './types.js'

const UnreadMessagesQuerySchema = z.object({ channelId: z.string().uuid().optional() })

const MarkMessagesReadBodySchema = z.strictObject({
  channelIds: z.array(z.string().uuid()).optional(),
  projectIds: z.array(z.string().uuid()).optional(),
  threadId: z.string().uuid().optional(),
})

export const registerUnreadDirectMessageRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/channels/unread', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const query = parseInput(UnreadMessagesQuerySchema, request.query ?? {}, reply)
    if (!query) return reply

    const items = await listUnreadChannelMessages(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    }, query.channelId)
    return createApiResponse(UnreadMessagesResponseSchema.parse({ items }))
  })

  app.post('/api/channels/unread/read', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
    const scope = parseInput(MarkMessagesReadBodySchema, request.body ?? {}, reply)
    if (!scope) return reply

    const changed = await markUnreadChannelMessagesRead(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    }, scope)
    await publishBulkRead(deps, actorContext, changed)
    return createApiResponse({ ok: true })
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
