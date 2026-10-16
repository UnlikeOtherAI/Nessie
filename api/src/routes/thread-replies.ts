import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'

import { followReplyThread, unfollowReplyThread } from '@nessie/runtime'
import { SetMessageThreadFollowBodySchema, ThreadMessageRecordSchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput, parseOutput, sendApiError } from '../lib/api.js'
import { readThreadMessageForViewer } from '../services/message-read-model.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import type { MessageDisclosureReadAuthority } from '../services/message-disclosure-read-model.js'
import type { RouteDeps } from './types.js'

const MessageParamsSchema = z.object({ threadId: z.string().uuid(), messageId: z.string().uuid() })

// Message-level reply threads (#233): single-message read (with the viewer's
// follow state) and explicit follow/unfollow of a reply thread.
export const registerThreadReplyRoutes = (
  app: FastifyInstance, deps: Pick<RouteDeps, 'prisma' | 'requireActorContext'>
    & Pick<MessageDisclosureReadAuthority, 'uoaEntitlementsDeps'>,
): void => {
  const { prisma, requireActorContext } = deps

  app.get('/api/threads/:threadId/messages/:messageId', { config: { reuseUoaRead: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const params = parseInput(MessageParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { threadId, messageId } = params
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const result = await readThreadMessageForViewer(prisma, {
      messageId, threadId: thread.id,
      uoaReadScope: requestUoaReadOf(actorContext), uoaEntitlementsDeps: deps.uoaEntitlementsDeps,
      viewer: { channelId: thread.channel.id, organizationId: actorContext.tenant.organizationId,
        teamId: actorContext.tenant.teamId ?? null, uoaIdentity: actorContext.actionContext.uoaIdentity,
        userId: actorContext.actor.actorId },
    })
    if (!result) {
      sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
      return reply
    }

    return createApiResponse({ ...result, message: parseOutput(ThreadMessageRecordSchema, result.message) })
  })

  app.put('/api/threads/:threadId/messages/:messageId/follow', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(SetMessageThreadFollowBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const { threadId, messageId } = request.params as {
      threadId: string
      messageId: string
    }
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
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
