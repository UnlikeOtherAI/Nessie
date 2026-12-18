import type { FastifyInstance } from 'fastify'
import { guestReachOf, selectedTeamIdOf } from '@nessie/db'
import {
  ChannelsInboxMarkReadInputSchema,
  ChannelsInboxUnreadResponseSchema,
  UnreadDirectMessagesResponseSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { ListThreadActivityQuerySchema, ThreadActivityResponseSchema } from '../contracts/thread-activity.js'
import { publishBulkRead } from './publish-bulk-read.js'
import { acknowledge, createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listThreadActivity, ThreadActivityReadChangedError } from '../services/thread-activity.js'
import {
  listChannelsInboxUnread,
  listUnreadChannelMessages,
  listUnreadDirectMessages,
  markChannelsInboxRead,
  markUnreadChannelMessagesRead,
  UnreadMessagesResponseSchema,
} from '../services/unread-direct-messages.js'
import type { RouteDeps } from './types.js'

const UnreadMessagesQuerySchema = z.object({ channelId: z.string().uuid().optional() })

const MarkMessagesReadBodySchema = z.strictObject({
  channelIds: z.array(z.string().uuid()).optional(),
  projectIds: z.array(z.string().uuid()).optional(),
  threadId: z.string().uuid().optional(),
})

export const registerUnreadDirectMessageRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  // A project guest's unread rooms are those of their projects (`UnreadMessageViewer.reach`).
  const guestReachArm = (tenant: object) => {
    const reach = guestReachOf(tenant)
    return reach ? { reach } : {}
  }
  app.get('/api/v1/messaging/channels/unread', { config: { guest: true } }, async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const query = parseInput(UnreadMessagesQuerySchema, request.query ?? {}, reply)
    if (!query) return reply

    const items = await listUnreadChannelMessages(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      ...guestReachArm(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    }, query.channelId)
    return createApiResponse(UnreadMessagesResponseSchema.parse({ items }))
  })

  app.post('/api/v1/messaging/channels/unread/read', { config: { guest: true } }, async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
    const scope = parseInput(MarkMessagesReadBodySchema, request.body ?? {}, reply)
    if (!scope) return reply

    const changed = await markUnreadChannelMessagesRead(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      ...guestReachArm(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    }, scope)
    await publishBulkRead(deps, actorContext, changed)
    return acknowledge()
  })

  app.get('/api/v1/messaging/direct-messages/unread', async (request, reply) => {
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

  app.get('/api/v1/messaging/channels/inbox/unread', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply

    const summary = await listChannelsInboxUnread(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    }, deps.personDisplays)
    return createApiResponse(ChannelsInboxUnreadResponseSchema.parse(summary))
  })

  app.get('/api/v1/messaging/channels/inbox/threads', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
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
  })

  app.post('/api/v1/messaging/channels/inbox/mark-read', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
    const body = parseInput(ChannelsInboxMarkReadInputSchema, request.body ?? {}, reply)
    if (!body) return reply

    const changed = await markChannelsInboxRead(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    }, body)
    await publishBulkRead(deps, actorContext, changed)
    return acknowledge()
  })
}
