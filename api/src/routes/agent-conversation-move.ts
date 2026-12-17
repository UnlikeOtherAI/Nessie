import type { PrismaClient } from '@prisma/client'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import {
  ConversationSourceRecordSchema, isAdminActor, isAdminRole, MoveConversationUpdatesBodySchema,
  MoveConversationUpdatesResultSchema, ThreadIdSchema, type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  announceConversationMove, listConversationSources, requestConversationMove, type ConversationMoveRequestRefusal,
} from '@nessie/team-admin/agent-source-conversation'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { isPersonsOwnSession } from '../lib/person-session.js'
import { routeParams } from '../lib/request-input.js'
import { resolveOriginalReaderEntitlements } from '../services/original-reader-authority.js'
import type { RouteDeps } from './types.js'

/**
 * What reports into a conversation of a person's agent DM, and moving it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, Doors).
 * Only the DM's own person, signed in themselves (`isPersonsOwnSession`): a
 * paired agent, MCP client or other credential acting for them, anybody
 * else, and an id of another room, person or team, read as a missing thread.
 * The rules are `requestConversationMove` and `listConversationSources`;
 * these handlers map outcomes to status codes. The move is audited in its own
 * transaction.
 */

/** HTTP status, code and words for each refusal. A foreign id and a missing one read alike. */
const REFUSALS: Record<ConversationMoveRequestRefusal, readonly [number, string, string, string?]> = {
  not_found: [404, 'THREAD_NOT_FOUND', 'Thread not found'],
  request_key_reused: [409, 'CLIENT_REQUEST_ID_REUSED',
    'That clientRequestId was already used for a different move. Send a new one.', 'clientRequestId'],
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

/**
 * The person asking, as the source loader and the move read them, from their
 * live entitlements as every other reader's are read (`request-helpers.ts`):
 * a membership that is no longer active (`denied`) reads as no viewer, so the
 * thread reads as missing; the admin role is the live one under UOA. Whether
 * UOA verified their membership keeps their own mailbox rule's name here as
 * on the trigger pages.
 */
const viewerOf = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const scope = {
    organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId,
  }
  const current = await resolveOriginalReaderEntitlements(prisma, { ...scope,
    uoaIdentity: actor.actionContext.uoaIdentity }, actor)
  if (current.kind === 'denied') return null
  return { ...scope, uoaMembershipVerified: current.kind === 'uoa',
    isOrganizationAdmin: current.kind === 'uoa' ? isAdminRole(current.organizationRole) : isAdminActor(actor) }
}

export const registerAgentConversationMoveRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, realtimeHub, requireActorContext, requireUserActor } = deps

  const notFound = (reply: FastifyReply): null => {
    sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
    return null
  }

  // The person themselves, and the conversation they named; anything else reads as a missing thread.
  const personAndThread = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return null
    if (!isPersonsOwnSession(request, actor)) return notFound(reply)
    const { threadId } = routeParams(request.params, 'threadId')
    return ThreadIdSchema.safeParse(threadId).success ? { actor, threadId } : notFound(reply)
  }

  // What reports here: the Triggers tab's list for the DM's person. A source
  // they did not set up, or may not read, comes with its kind and no name.
  app.get('/api/v1/agents/threads/:threadId/sources', async (request, reply) => {
    const asked = personAndThread(request, reply)
    if (!asked) return reply
    const { actor, threadId } = asked
    const viewer = await viewerOf(prisma, actor)
    const sources = viewer ? await listConversationSources(prisma, { viewer, threadId }) : null
    if (!sources) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse(ConversationSourceRecordSchema.array().parse(sources))
  })

  app.post('/api/v1/agents/threads/:threadId/move-updates', async (request, reply) => {
    const asked = personAndThread(request, reply)
    if (!asked) return reply
    const { actor, threadId } = asked
    const body = parseInput(MoveConversationUpdatesBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const viewer = await viewerOf(prisma, actor)
    if (!viewer) return notFound(reply) ?? reply

    const outcome = await requestConversationMove(prisma, {
      actor: viewer,
      from: { threadId },
      to: body.to === 'new' ? 'new' : { threadId: body.to },
      title: body.title,
      ...(body.clientRequestId ? { requestKey: `rest:${body.clientRequestId}` } : {}),
      audit: { actorType: 'user', actorId: actor.actor.actorId, requestId: actor.actionContext.requestId,
        via: 'rest', ipAddress: request.ip ?? null, userAgent: request.headers['user-agent'] ?? null },
    })
    if (outcome.kind === 'refused') {
      const [status, code, message, field] = REFUSALS[outcome.reason]
      sendApiError(reply, status, code, message, field, { reason: outcome.reason })
      return reply
    }
    // A repeat announces too: it carries nothing, and catches up a screen a crash after commit left stale.
    await announceConversationMove(realtimeHub, outcome).catch((error: unknown) => {
      request.log.error({ err: error, threadId }, '[conversations] the move was not announced')
    })
    return createApiResponse(MoveConversationUpdatesResultSchema.parse({
      agentId: outcome.agentId, channelId: outcome.channelId, threadId: outcome.threadId, created: outcome.created,
      repeated: outcome.repeated,
      moved: outcome.moved.map(({ id, kind, name, fromThreadId }) => ({ id, kind, name, fromThreadId })),
      keptBehind: outcome.keptBehind.map(({ id, kind, name, threadId: stayed, reason }) =>
        ({ id, kind, name, threadId: stayed, reason })),
    }))
  })
}
