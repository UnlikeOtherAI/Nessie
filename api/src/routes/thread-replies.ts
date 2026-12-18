import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { reachOf } from '@nessie/db'

import { followReplyThread, unfollowReplyThread } from '@nessie/runtime'
import { SetMessageThreadFollowBodySchema, ThreadMessageRecordSchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { messageDisplayScopeOf } from '../lib/viewer-scope.js'
import {
  mapMessageRecordWithAttachments,
  messageInclude,
} from '../services/message-read-model.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { registerReferenceListRoutes } from './reference-list.js'
import type { RouteDeps } from './types.js'

// Message-level reply threads (#233): single-message read (with the viewer's
// follow state) and explicit follow/unfollow of a reply thread.
export const registerThreadReplyRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerReferenceListRoutes(app, deps)
  const { prisma, requireActorContext } = deps

  app.get('/api/v1/messaging/threads/:threadId/messages/:messageId', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId, messageId } = routeParams(request.params, 'threadId', 'messageId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      reachOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const message = await prisma.message.findFirst({
      where: { id: messageId, threadId: thread.id, role: { not: 'system' } },
      include: messageInclude,
    })
    if (!message) {
      sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
      return reply
    }

    // Follows are keyed by the reply-thread root, so for a reply the viewer's
    // follow state lives under its root message.
    const followRootId = message.rootMessageId ?? message.id
    const follow = await prisma.messageThreadFollow.findUnique({
      where: {
        rootMessageId_userId: {
          rootMessageId: followRootId,
          userId: actorContext.actor.actorId,
        },
      },
      select: { rootMessageId: true },
    })

    return createApiResponse({
      message: ThreadMessageRecordSchema.parse(
        await mapMessageRecordWithAttachments(prisma, message, {
          signedThreadRead: request.authenticatedWith === 'session',
          sourceActor: actorContext,
          channelId: thread.channel.id,
          organizationId: actorContext.tenant.organizationId,
          personDisplays: deps.personDisplays,
          teamId: actorContext.tenant.teamId ?? null,
          displayScope: messageDisplayScopeOf(actorContext),
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          userId: actorContext.actor.actorId,
        }),
      ),
      viewerFollowing: follow !== null,
    })
  })

  app.put('/api/v1/messaging/threads/:threadId/messages/:messageId/follow', { config: { guest: true } },
    async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(SetMessageThreadFollowBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const { threadId, messageId } = routeParams(request.params, 'threadId', 'messageId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      reachOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    // Only visible root messages own a followable reply thread.
    const message = await prisma.message.findFirst({
      where: { id: messageId, threadId: thread.id, rootMessageId: null, role: { not: 'system' } },
      select: { id: true },
    })
    if (!message) {
      sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
      return reply
    }

    if (body.following) {
      await followReplyThread(prisma, {
        rootMessageId: message.id,
        userIds: [actorContext.actor.actorId],
      })
    } else {
      await unfollowReplyThread(prisma, {
        rootMessageId: message.id,
        userId: actorContext.actor.actorId,
      })
    }

    return createApiResponse({ following: body.following })
  })
}
