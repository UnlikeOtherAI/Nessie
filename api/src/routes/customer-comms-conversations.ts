import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import {
  CommsAssigneeListResponseSchema,
  CommsClaimInputSchema,
  CommsConversationDetailSchema,
  CommsConversationListQuerySchema,
  CommsConversationListResponseSchema,
  CommsConversationPatchInputSchema,
  CommsNoteInputSchema,
  type CommsAutomation,
  type CommsConversationSummary,
} from '@nessie/schemas'
import { commsReplyLimit, commsReplyWindow } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  eligibleCommsResponders,
  loadCommsConversationAccess,
  visibleCommsEndpointIds,
} from '../services/comms/access.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { loadCommsMessagePage } from '../services/comms/message-page.js'
import { commsConversationAutomation, loadCommsAutomationContext } from '../services/comms/automation.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const AssigneesQuerySchema = z.object({ conversationId: z.string().uuid() }).strict()
const CursorSchema = z.object({
  at: z.string().datetime().nullable(),
  id: z.string().uuid(),
})
const decodeCursor = (value: string) => {
  try {
    return CursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
  } catch {
    return null
  }
}
const encodeCursor = (row: { oldestNeedsReplyAt: Date | null; id: string }) =>
  Buffer.from(JSON.stringify({
    at: row.oldestNeedsReplyAt?.toISOString() ?? null,
    id: row.id,
  })).toString('base64url')

const streamsWithProvider = {
  include: { stream: { include: { endpoint: { select: { provider: true, roomChannelId: true } } } } },
} as const

type ConversationWithStreams = Prisma.CommsConversationGetPayload<{
  include: { streams: typeof streamsWithProvider }
}>

/** A responder or manager grant on every stream: who may handle a conversation, as access.ts decides it. */
const handlesEvery = (grants: ReadonlyArray<ReadonlyArray<{ role: string }>>): boolean =>
  grants.every((forStream) => forStream.some((grant) => grant.role === 'responder' || grant.role === 'manager'))

const summary = (
  conversation: ConversationWithStreams,
  assignedUserLabel: string | null,
  automation: CommsAutomation,
): CommsConversationSummary => {
  const stream = conversation.streams[0]!.stream
  return {
    id: conversation.id,
    topic: conversation.topic,
    state: conversation.state,
    endpointId: stream.endpointId,
    customerLabel: stream.customerDisplayName ?? stream.customerAddress,
    assignedUserId: conversation.assignedUserId,
    assignedUserLabel,
    latestMessageAt: conversation.latestMessageAt?.toISOString() ?? null,
    oldestNeedsReplyAt: conversation.oldestNeedsReplyAt?.toISOString() ?? null,
    resolutionOutcome: conversation.resolutionOutcome,
    revision: conversation.revision,
    provider: stream.endpoint.provider,
    automation,
  }
}

export const registerCustomerCommsConversationRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  meta: CommsMetaRuntime | null = null,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const humanAgentTag = meta?.config.humanAgentTag ?? false
  const actorFor = (
    request: Parameters<typeof requireActorContext>[0],
    reply: Parameters<typeof sendApiError>[0],
  ) => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }

  app.get('/api/comms/conversations', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const query = parseInput(CommsConversationListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const cursor = query.cursor ? decodeCursor(query.cursor) : null
    if (query.cursor && !cursor) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid conversation cursor')
    }
    const visibleEndpointIds = await visibleCommsEndpointIds(prisma, actor)
    const conditions: Prisma.CommsConversationWhereInput[] = [
      { streams: { some: { stream: { endpointId: { in: visibleEndpointIds } } } } },
      { streams: { every: { stream: { endpointId: { in: visibleEndpointIds } } } } },
    ]
    if (query.endpointId) {
      conditions.push({ streams: { some: { stream: { endpointId: query.endpointId } } } })
    }
    if (query.search) {
      conditions.push({ OR: [
        { topic: { contains: query.search, mode: 'insensitive' } },
        { streams: { some: { stream: { customerAddress: {
          contains: query.search, mode: 'insensitive',
        } } } } },
        { streams: { some: { stream: { customerDisplayName: {
          contains: query.search, mode: 'insensitive',
        } } } } },
      ] })
    }
    if (cursor?.at) {
      const at = new Date(cursor.at)
      conditions.push({ OR: [
        { oldestNeedsReplyAt: { gt: at } },
        { oldestNeedsReplyAt: at, id: { gt: cursor.id } },
        { oldestNeedsReplyAt: null },
      ] })
    } else if (cursor) {
      conditions.push({ oldestNeedsReplyAt: null, id: { gt: cursor.id } })
    }
    const rows = await prisma.commsConversation.findMany({
      where: {
        organizationId: actor.tenant.organizationId,
        AND: conditions,
        ...(query.view === 'mine' ? { assignedUserId: actor.actor.actorId }
          : query.view === 'unassigned' ? { assignedUserId: null } : {}),
        ...(query.state ? { state: query.state } : {}),
      },
      include: { streams: {
        orderBy: { streamId: 'asc' },
        include: { stream: { include: { endpoint: { select: {
          provider: true, roomChannelId: true,
          grants: { where: { userId: actor.actor.actorId }, select: { role: true } },
        } } } } },
      } },
      orderBy: [
        { oldestNeedsReplyAt: { sort: 'asc', nulls: 'last' } },
        { id: 'asc' },
      ],
      take: 51,
    })
    const page = rows.slice(0, 50)
    // Three queries for the page, whatever its size: the assignees' names,
    // the channels' responders and the runs in flight on its threads.
    const [users, automation] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: page.flatMap((row) => row.assignedUserId ? [row.assignedUserId] : []) } },
        select: { id: true, displayName: true },
      }),
      loadCommsAutomationContext(prisma, {
        endpointIds: page.flatMap((row) => row.streams.map(({ stream }) => stream.endpointId)),
        threadIds: page.flatMap((row) => row.agentThreadId ? [row.agentThreadId] : []),
      }),
    ])
    const labels = new Map(users.map((user) => [user.id, user.displayName]))
    return createApiResponse(CommsConversationListResponseSchema.parse({
      conversations: page.map((row) => summary(
        row,
        row.assignedUserId ? labels.get(row.assignedUserId) ?? null : null,
        commsConversationAutomation(row, automation,
          handlesEvery(row.streams.map(({ stream }) => stream.endpoint.grants))),
      )),
      ...(rows.length > 50 && page.at(-1)
        ? { nextCursor: encodeCursor(page[page.length - 1]!) } : {}),
    }))
  })

  app.get('/api/comms/conversations/:id', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    const { conversation, permissions } = access
    const [user, messagePage, lastInbound, automation] = await Promise.all([
      conversation.assignedUserId
        ? prisma.user.findUnique({
          where: { id: conversation.assignedUserId },
          select: { displayName: true },
        }) : null,
      loadCommsMessagePage(prisma, conversation.id),
      prisma.commsMessage.groupBy({
        by: ['streamId'],
        where: { conversationId: conversation.id, kind: 'inbound' },
        _max: { occurredAt: true },
      }),
      loadCommsAutomationContext(prisma, {
        endpointIds: conversation.streams.map(({ stream }) => stream.endpointId),
        threadIds: conversation.agentThreadId ? [conversation.agentThreadId] : [],
      }),
    ])
    const lastInboundAt = new Map(lastInbound.map((row) => [row.streamId, row._max.occurredAt]))
    const now = new Date()
    return createApiResponse(CommsConversationDetailSchema.parse({
      conversation: {
        ...summary(conversation, user?.displayName ?? null,
          commsConversationAutomation(conversation, automation, permissions.canClaim)),
        sendFenceRevision: conversation.sendFenceRevision,
        permissions,
        // The window is the viewer's: a person, who may use Human Agent's
        // 7 days where the deployment holds it. Email has neither window nor limit.
        streams: conversation.streams.map(({ stream }) => ({
          id: stream.id,
          endpointId: stream.endpointId,
          subject: stream.subject,
          customerAddress: stream.customerAddress,
          provider: stream.endpoint.provider,
          customerDisplayName: stream.customerDisplayName,
          replyWindow: commsReplyWindow({
            provider: stream.endpoint.provider,
            lastInboundAt: lastInboundAt.get(stream.id) ?? null,
            author: 'person',
            humanAgentTag,
            now,
          }),
          replyLimit: commsReplyLimit(stream.endpoint.provider),
        })),
      },
      messages: messagePage.messages,
      ...(messagePage.nextCursor ? { nextMessagesCursor: messagePage.nextCursor } : {}),
    }))
  })

  app.get('/api/comms/assignees', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const query = parseInput(AssigneesQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const access = await loadCommsConversationAccess(prisma, actor, query.conversationId)
    if (!access) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    const teamIds = [...new Set(access.conversation.streams.map(
      (link) => link.stream.endpoint.teamId,
    ))]
    const endpointIds = access.conversation.streams.map(
      (link) => link.stream.endpointId,
    )
    const users = await eligibleCommsResponders(prisma, actor, teamIds, endpointIds)
    return createApiResponse(CommsAssigneeListResponseSchema.parse({ assignees: users }))
  })

  app.post('/api/comms/conversations/:id/notes', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsNoteInputSchema, request.body, reply)
    if (!params || !input) return reply
    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access?.permissions.canNote) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    }
    const note = await prisma.$transaction(async (tx) => {
      const created = await tx.commsMessage.create({
        data: {
          conversationId: params.id,
          kind: 'note',
          body: input.body,
          authorUserId: actor.actor.actorId,
          occurredAt: new Date(),
        },
      })
      await tx.commsConversation.update({
        where: { id: params.id },
        data: { revision: { increment: 1 }, sendFenceRevision: { increment: 1 } },
      })
      return created
    })
    return createApiResponse({ id: note.id })
  })

  app.post('/api/comms/conversations/:id/claim', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsClaimInputSchema, request.body, reply)
    if (!params || !input) return reply
    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access?.permissions.canClaim) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    }
    const claimed = await prisma.$transaction(async (tx) => {
      const changed = await tx.commsConversation.updateMany({
        where: {
          id: params.id,
          organizationId: actor.tenant.organizationId,
          revision: input.expectedRevision,
          OR: [{ assignedUserId: null }, { assignedUserId: actor.actor.actorId }],
        },
        data: {
          assignedUserId: actor.actor.actorId,
          // Taking over is a person's pause: the channel's agent stops, and
          // any words it left when it asked for help are answered by this.
          automationPausedAt: new Date(),
          automationPausedReason: 'person',
          automationPausedDetail: null,
          revision: { increment: 1 },
          sendFenceRevision: { increment: 1 },
        },
      })
      if (changed.count !== 1) return false
      await tx.commsActivity.create({
        data: {
          organizationId: actor.tenant.organizationId,
          conversationId: params.id,
          actorUserId: actor.actor.actorId,
          kind: 'claimed',
          detail: { fromUserId: access.conversation.assignedUserId,
            toUserId: actor.actor.actorId },
        },
      })
      return true
    })
    if (!claimed) {
      return sendApiError(reply, 409, 'CONVERSATION_CHANGED', 'The conversation changed; reload it')
    }
    return createApiResponse({ revision: input.expectedRevision + 1 })
  })

  app.patch('/api/comms/conversations/:id', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsConversationPatchInputSchema, request.body, reply)
    if (!params || !input) return reply
    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access?.permissions.canUpdateState) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    }
    if (input.assignedUserId !== undefined && !access.permissions.canAssign) {
      return sendApiError(reply, 403, 'ASSIGNMENT_FORBIDDEN', 'Manager access is required to assign this conversation')
    }
    if (input.state === 'needs_routing' || input.state === 'snoozed'
      || input.state === 'closed_inactivity') {
      return sendApiError(reply, 409, 'STATE_REQUIRES_WORKFLOW', 'Use the dedicated workflow for this state')
    }
    if (input.state === 'resolved' && access.conversation.oldestNeedsReplyAt) {
      return sendApiError(reply, 409, 'REPLY_REQUIRED', 'Handle the outstanding customer reply first')
    }
    if (input.state === 'waiting_on_customer' && access.conversation.oldestNeedsReplyAt) {
      return sendApiError(reply, 409, 'REPLY_REQUIRED', 'A customer reply is still outstanding')
    }
    if (input.state === 'needs_reply' && !access.conversation.oldestNeedsReplyAt) {
      return sendApiError(reply, 409, 'NO_REPLY_OBLIGATION', 'No customer reply is outstanding')
    }
    if (input.assignedUserId) {
      const teamIds = access.conversation.streams.map((link) => link.stream.endpoint.teamId)
      const endpointIds = access.conversation.streams.map(
        (link) => link.stream.endpointId,
      )
      const eligible = await eligibleCommsResponders(prisma, actor, teamIds, endpointIds)
      if (!eligible.some((user) => user.id === input.assignedUserId)) {
        return sendApiError(reply, 409, 'ASSIGNEE_NOT_ELIGIBLE', 'Assignee cannot access this conversation')
      }
    }
    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.commsConversation.updateMany({
        where: {
          id: params.id,
          organizationId: actor.tenant.organizationId,
          revision: input.expectedRevision,
        },
        data: {
          ...(input.topic !== undefined ? { topic: input.topic } : {}),
          ...(input.state !== undefined ? { state: input.state } : {}),
          ...(input.assignedUserId !== undefined ? {
            assignedUserId: input.assignedUserId,
            previousAssignedUserId: access.conversation.assignedUserId,
            automationPausedAt: new Date(),
            automationPausedReason: 'person',
            automationPausedDetail: null,
          } : {}),
          revision: { increment: 1 },
          sendFenceRevision: { increment: 1 },
        },
      })
      if (changed.count !== 1) return false
      if (input.assignedUserId !== undefined) {
        await tx.commsActivity.create({
          data: {
            organizationId: actor.tenant.organizationId,
            conversationId: params.id,
            actorUserId: actor.actor.actorId,
            kind: 'assigned',
            detail: { fromUserId: access.conversation.assignedUserId,
              toUserId: input.assignedUserId },
          },
        })
      }
      if (input.state !== undefined) {
        await tx.commsActivity.create({
          data: {
            organizationId: actor.tenant.organizationId,
            conversationId: params.id,
            actorUserId: actor.actor.actorId,
            kind: 'state_changed',
            detail: { from: access.conversation.state, to: input.state },
          },
        })
      }
      return true
    })
    if (!updated) {
      return sendApiError(reply, 409, 'CONVERSATION_CHANGED', 'The conversation changed; reload it')
    }
    return createApiResponse({ revision: input.expectedRevision + 1 })
  })
}
