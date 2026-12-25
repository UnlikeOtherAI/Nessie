import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  ListThreadMessagesQuerySchema, ThreadMessageRecordSchema, type ListThreadMessagesQuery,
} from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
import { listThreadMessages } from '../services/message-read-model.js'
import { findThreadForUser } from '../services/thread-read-access.js'
import type { RouteDeps } from './types.js'

/** For a thread already admitted by the live resource checks. Both the
 * direct feed and the sender's first pages must use the same disclosure
 * and author projection, including the caller's own send keys.
 */
export const readThreadMessagePageWithSync = async (
  deps: Pick<RouteDeps, 'prisma' | 'personDisplays'>, actor: AuthorizedActionContext,
  signedThreadRead: boolean, threadId: string, query: ListThreadMessagesQuery = {},
) => {
  const page = await listThreadMessages(deps.prisma, threadId, {
    signedThreadRead,
    sourceActor: actor,
    after: query.after,
    before: query.before,
    updatedSince: query.updatedSince,
    fromCreatedAt: query.fromCreatedAt,
    limit: query.limit,
    senderId: query.senderId,
    rootMessageId: query.rootMessageId,
    organizationId: actor.tenant.organizationId,
    ...(actor.actor.actorType === 'user' ? { viewerUserId: actor.actor.actorId, includeAuthorSendKeys: true } : {}),
    personDisplays: deps.personDisplays,
    teamId: actor.tenant.teamId ?? null,
    uoaIdentity: actor.actionContext.uoaIdentity,
  })
  return {
    response: createApiResponse(ThreadMessageRecordSchema.array().parse(page.data), page.meta),
    syncAt: page.syncAt,
  }
}

export const readThreadMessagePage = async (
  deps: Pick<RouteDeps, 'prisma' | 'personDisplays'>, actor: AuthorizedActionContext,
  signedThreadRead: boolean, threadId: string, query: ListThreadMessagesQuery = {},
) => (await readThreadMessagePageWithSync(deps, actor, signedThreadRead, threadId, query)).response

export const registerThreadMessageReadRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  app.get('/api/v1/messaging/threads/:threadId/messages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId } = routeParams(request.params, 'threadId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const query = parseInput(ListThreadMessagesQuerySchema, request.query ?? {}, reply)
    if (!query) {
      return reply
    }
    if (query.channelId && query.channelId.toLowerCase() !== thread.channel.id) {
      return sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
    }
    const { response, syncAt } = await readThreadMessagePageWithSync(
      deps, actorContext, request.authenticatedWith === 'session', thread.id, query,
    )
    reply.header('Cache-Control', 'private, no-store')
    reply.header('X-Nessie-Sync-At', syncAt)
    return response
  })
}
