import type { FastifyInstance, FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import {
  ConversationSourceRecordSchema, isAdminActor, MoveConversationUpdatesBodySchema, MoveConversationUpdatesResultSchema,
  ThreadIdSchema, type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  announceConversationMove, listConversationSources, requestConversationMove, type MoveRefusalReason,
} from '@nessie/team-admin/agent-source-conversation'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
import { emitAuditEvent } from '../services/audit.js'
import type { RouteDeps } from './types.js'

/**
 * What reports into a conversation of a person's agent DM, and moving it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, Doors).
 * Only the DM's own person: anybody else, and an id of another room, person
 * or team, reads as a missing thread. The rules are `requestConversationMove`
 * and `listConversationSources`; these handlers map outcomes to status codes.
 */

/** HTTP status, code and words for each refusal. A foreign id and a missing one read alike. */
const REFUSALS: Record<MoveRefusalReason, readonly [number, string, string, string?]> = {
  not_found: [404, 'THREAD_NOT_FOUND', 'Thread not found'],
  destination_not_found: [404, 'DESTINATION_NOT_FOUND', 'That conversation was not found in this chat.', 'to'],
  nothing_to_move: [409, 'NOTHING_TO_MOVE', 'Nothing reports into this conversation.'],
  skip_when_empty: [409, 'SKIP_WHEN_EMPTY',
    'A schedule that posts only when its own conversation has something new stays where it is.'],
  same_conversation: [409, 'SAME_CONVERSATION', 'These updates already report into that conversation.', 'to'],
  general: [422, 'DESTINATION_REFUSED', 'Updates cannot move to General.', 'to'],
  workspace: [422, 'DESTINATION_REFUSED', 'That conversation is a ticket, document or event workspace.', 'to'],
  sms: [422, 'DESTINATION_REFUSED', 'That is a text-message thread.', 'to'],
  booking: [422, 'DESTINATION_REFUSED', 'That is a booking thread.', 'to'],
  email: [422, 'DESTINATION_REFUSED', 'That is an email thread.', 'to'],
  wireframe: [422, 'DESTINATION_REFUSED', 'That conversation belongs to a wireframe.', 'to'],
  dashboard: [422, 'DESTINATION_REFUSED', 'That conversation belongs to a dashboard.', 'to'],
  clients: [422, 'DESTINATION_REFUSED', 'That conversation belongs to Clients.', 'to'],
  other_agent: [422, 'DESTINATION_REFUSED', 'That conversation is with another agent.', 'to'],
}

/** The person asking, as the source loader and the move read them. */
const viewerOf = (actor: AuthorizedActionContext) => ({
  isOrganizationAdmin: isAdminActor(actor),
  organizationId: actor.tenant.organizationId,
  teamId: selectedTeamIdOf(actor.tenant),
  userId: actor.actor.actorId,
})

export const registerAgentConversationMoveRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, realtimeHub, requireActorContext, requireUserActor } = deps

  const threadOf = (params: unknown, reply: FastifyReply): string | null => {
    const { threadId } = routeParams(params, 'threadId')
    if (ThreadIdSchema.safeParse(threadId).success) return threadId
    sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
    return null
  }

  // What reports here: the Triggers tab's list for the DM's person. A source
  // they did not set up, or may not read, comes with its kind and no name.
  app.get('/api/v1/agents/threads/:threadId/sources', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const threadId = threadOf(request.params, reply)
    if (!threadId) return reply
    const sources = await listConversationSources(prisma, { viewer: viewerOf(actor), threadId })
    if (!sources) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse(ConversationSourceRecordSchema.array().parse(sources))
  })

  app.post('/api/v1/agents/threads/:threadId/move-updates', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const threadId = threadOf(request.params, reply)
    if (!threadId) return reply
    const body = parseInput(MoveConversationUpdatesBodySchema, request.body ?? {}, reply)
    if (!body) return reply

    const outcome = await requestConversationMove(prisma, {
      actor: viewerOf(actor),
      from: { threadId },
      to: body.to === 'new' ? 'new' : { threadId: body.to },
      title: body.title,
      ...(body.clientRequestId ? { requestKey: `${actor.actor.actorId}:${body.clientRequestId}` } : {}),
    })
    if (outcome.kind === 'refused') {
      const [status, code, message, field] = REFUSALS[outcome.reason]
      sendApiError(reply, status, code, message, field, { reason: outcome.reason })
      return reply
    }
    if (!outcome.repeated) {
      await emitAuditEvent(prisma, {
        actorContext: actor,
        action: 'conversation.updates_moved',
        resourceType: 'thread',
        resourceId: outcome.threadId,
        outcome: 'success',
        metadata: { agentId: outcome.agentId, channelId: outcome.channelId, created: outcome.created,
          fromThreadId: threadId, sourceIds: outcome.moved.map((source) => source.id) },
      })
      await announceConversationMove(realtimeHub, outcome).catch((error: unknown) => {
        request.log.error({ err: error, threadId }, '[conversations] the move was not announced')
      })
    }
    return createApiResponse(MoveConversationUpdatesResultSchema.parse({
      agentId: outcome.agentId, channelId: outcome.channelId, threadId: outcome.threadId, created: outcome.created,
      repeated: outcome.repeated, moved: outcome.moved, keptBehind: outcome.keptBehind,
    }))
  })
}
