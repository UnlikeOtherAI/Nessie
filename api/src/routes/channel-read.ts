import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import { parseOrganizationId, parseThreadId, parseUserId } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { createApiResponse, sendApiError } from '../lib/api.js'
import type { ThreadReader } from '../services/message-read-state.js'
import { markFollowedThreadsRead, markRoomRead, type WideReadResult } from '../services/room-read.js'
import type { RouteDeps } from './types.js'

const readerOf = (actorContext: AuthorizedActionContext): ThreadReader => ({
  organizationId: actorContext.tenant.organizationId,
  sourceActor: actorContext,
  teamId: selectedTeamIdOf(actorContext.tenant),
  uoaIdentity: actorContext.actionContext.uoaIdentity,
  userId: actorContext.actor.actorId,
})

/**
 * "Mark as read" for a room, and "Mark all read" for Threads.
 *
 * Both answer `{ complete, threadIds }`: `complete` is false when the call
 * stopped at its bound (`services/room-read.ts`) and a second call would read
 * more. A reply the person may not read is never acknowledged, so a room can
 * come back complete with a badge still standing on it.
 */
export const registerChannelReadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, realtimeHub, requireActorContext, requireUserActor } = deps

  // The same recipient-private event a single acknowledgement publishes, once
  // per thread touched, so the reader's other sessions refresh what they show.
  const announce = async (actorContext: AuthorizedActionContext, result: WideReadResult) => {
    const organizationId = actorContext.tenant.organizationId
    for (const threadId of result.threadIds) {
      await realtimeHub.publishWs([
        { kind: 'organization', organizationId },
        {
          kind: 'user',
          organizationId: parseOrganizationId(organizationId),
          userId: parseUserId(actorContext.actor.actorId),
        },
      ], { data: { threadId: parseThreadId(threadId) }, event: 'thread.read' })
    }
  }

  app.post('/api/channels/:channelId/read', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const channelId = z.string().uuid().safeParse((request.params as { channelId?: unknown }).channelId)
    const result = channelId.success
      ? await markRoomRead(prisma, channelId.data, readerOf(actorContext))
      : null
    if (!result) {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel not found')
      return reply
    }
    await announce(actorContext, result)
    return createApiResponse(result)
  })

  app.post('/api/threads/activity/read', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const result = await markFollowedThreadsRead(prisma, readerOf(actorContext), deps.personDisplays)
    await announce(actorContext, result)
    return createApiResponse(result)
  })
}
