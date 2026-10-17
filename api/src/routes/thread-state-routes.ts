import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { parseOrganizationId, parseUserId, RunThinkingLogSchema, ThreadThinkingSchema } from '@nessie/schemas'
import { MarkThreadReadBodySchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { canUserReadRunBasis } from '../services/run-disclosure.js'
import { findThreadForUser, markThreadRead } from '../services/message-read-state.js'
import { loadRunThinkingLog, loadThreadThinking } from '../services/run-thinking.js'
import type { RouteDeps } from './types.js'

type ThreadStateRouteDeps = Pick<RouteDeps, 'prisma' | 'realtimeHub' | 'requireActorContext'>

export const registerThreadStateRoutes = (app: FastifyInstance, deps: ThreadStateRouteDeps): void => {
  const { prisma, realtimeHub, requireActorContext } = deps

  app.get('/api/threads/:threadId/thinking', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { threadId } = request.params as { threadId: string }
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
    return createApiResponse(
      ThreadThinkingSchema.parse(await loadThreadThinking(prisma, thread.id, {
        organizationId: actorContext.tenant.organizationId,
        teamId: actorContext.tenant.teamId ?? null,
        userId: actorContext.actor.actorId,
        uoaIdentity: actorContext.actionContext.uoaIdentity,
      })),
    )
  })

  app.get('/api/threads/:threadId/runs/:runId/thinking', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { threadId, runId } = request.params as { threadId: string; runId: string }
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
    const log = await loadRunThinkingLog(prisma, {
      runId,
      threadId: thread.id,
      viewer: {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity,
        userId: actorContext.actor.actorId,
      },
    })
    if (!log) {
      sendApiError(reply, 404, 'RUN_NOT_FOUND', 'Run not found')
      return reply
    }
    const readable = await canUserReadRunBasis(prisma, {
      organizationId: actorContext.tenant.organizationId,
      runId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    if (!readable) {
      sendApiError(reply, 404, 'RUN_NOT_FOUND', 'Run not found')
      return reply
    }
    return createApiResponse(RunThinkingLogSchema.parse(log))
  })

  app.post('/api/threads/:threadId/read', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { threadId } = request.params as { threadId: string }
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
    const body = parseInput(MarkThreadReadBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const marked = await markThreadRead(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId ?? null,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      rootMessageId: body.rootMessageId,
      lastReadMessageId: body.lastReadMessageId,
      threadId: thread.id,
      userId: actorContext.actor.actorId,
    })
    if (!marked) {
      sendApiError(reply, 404, 'REPLY_ROOT_NOT_FOUND', 'Reply conversation not found')
      return reply
    }
    await realtimeHub.publishWs([
      { kind: 'organization', organizationId: actorContext.tenant.organizationId },
      {
        kind: 'user',
        organizationId: parseOrganizationId(actorContext.tenant.organizationId),
        userId: parseUserId(actorContext.actor.actorId),
      },
    ], {
      data: { rootMessageId: body.rootMessageId, threadId: thread.id },
      event: 'thread.read',
    })
    return reply.code(200).send(createApiResponse({ ok: true }))
  })
}
