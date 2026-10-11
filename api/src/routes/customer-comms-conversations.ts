import type { FastifyInstance } from 'fastify'
import {
  CommsAssigneeListResponseSchema,
  CommsClaimInputSchema,
  CommsConversationDetailSchema,
  CommsConversationListQuerySchema,
  CommsConversationListResponseSchema,
  CommsConversationPatchInputSchema,
  CommsNoteInputSchema,
} from '@nessie/schemas'
import { commsReplyLimit, commsReplyWindow } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  eligibleCommsResponders,
  loadCommsConversationAccess,
} from '../services/comms/access.js'
import {
  commsConversationOrder,
  commsConversationsAfter,
  commsConversationWhere,
  decodeCommsConversationCursor,
  encodeCommsConversationCursor,
  resolveCommsConversationScope,
} from '../services/comms/conversation-query.js'
import { commsConversationSummary } from '../services/comms/conversation-summary.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { loadCommsMessagePage } from '../services/comms/message-page.js'
import { commsConversationAutomation, loadCommsAutomationContext } from '../services/comms/automation.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import { createContactServiceDeps } from '../services/comms/contacts/deps.js'
import { loadContactLabels, loadContactSummaries } from '../services/comms/contacts/read.js'
import { evaluateSuggestionsForContact } from '../services/comms/contacts/suggestions.js'
import { loadCommsLatestDeliveries } from '../services/comms/latest-delivery.js'
import { loadCommsLatestMessages } from '../services/comms/message-preview.js'
import { deepCrmConnectionFor } from './comms/customer-read.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const AssigneesQuerySchema = z.object({ conversationId: z.string().uuid() }).strict()
/** A conversation's streams, as far as naming its contact needs them. */
type ContactStreams = { id: string; streams: Array<{ streamId: string; stream: { identityId: string | null } }> }

/** The conversation's contact, derived through its first stream's identity. */
type ConversationContact = { id: string; label: string } | null

/** A responder or manager grant on every stream: who may handle a conversation, as access.ts decides it. */
const handlesEvery = (grants: ReadonlyArray<ReadonlyArray<{ role: string }>>): boolean =>
  grants.every((forStream) => forStream.some((grant) => grant.role === 'responder' || grant.role === 'manager'))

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
  // Contact labels read a linked record's name live, under the viewer
  // (contact-identities/identity-model.md §3), through a minute-long cache.
  const contacts = createContactServiceDeps({
    prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
  })
  /**
   * Each conversation's contact, through the identity of its first stream by
   * stream id — the stream the summary names the customer by.
   */
  const conversationContacts = async (
    actor: NonNullable<ReturnType<typeof actorFor>>,
    rows: ContactStreams[],
  ): Promise<Map<string, ConversationContact>> => {
    const identityOf = (row: ContactStreams) => [...row.streams]
      .sort((left, right) => left.streamId.localeCompare(right.streamId))[0]?.stream.identityId ?? null
    const identityIds = rows.flatMap((row) => identityOf(row) ?? [])
    const identities = identityIds.length === 0 ? [] : await prisma.commsContactIdentity.findMany({
      where: { id: { in: identityIds } }, select: { id: true, contactId: true },
    })
    const contactOf = new Map(identities.map((identity) => [identity.id, identity.contactId]))
    const labels = await loadContactLabels(contacts, actor, [...new Set(contactOf.values())])
    return new Map(rows.map((row) => {
      const contactId = contactOf.get(identityOf(row) ?? '')
      return [row.id, contactId ? { id: contactId, label: labels.get(contactId) ?? '' } : null]
    }))
  }

  app.get('/api/comms/conversations', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const query = parseInput(CommsConversationListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    // parseInput types the schema's input side; its default has applied.
    const sort = query.sort ?? 'waiting'
    const cursor = query.cursor ? decodeCommsConversationCursor(query.cursor, sort) : null
    if (query.cursor && !cursor) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid conversation cursor')
    }
    const scope = await resolveCommsConversationScope(prisma, actor, query.teamId)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    const where = commsConversationWhere(scope, query)
    const rows = await prisma.commsConversation.findMany({
      where: cursor ? { AND: [where, commsConversationsAfter(cursor)] } : where,
      include: { streams: { include: { stream: { include: {
        endpoint: { select: {
          provider: true, roomChannelId: true,
          grants: { where: { userId: actor.actor.actorId }, select: { role: true } },
        } },
      } } } } },
      orderBy: commsConversationOrder(sort),
      take: 51,
    })

    const page = rows.slice(0, 50)
    // Four queries for the page, whatever its size: the assignees' names, the
    // latest messages, the channels' responders and the runs in flight on its threads.
    const [users, latestMessages, automation] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: page.flatMap((row) => row.assignedUserId ? [row.assignedUserId] : []) } },
        select: { id: true, displayName: true },
      }),
      loadCommsLatestMessages(prisma, page.map((row) => row.id)),
      loadCommsAutomationContext(prisma, {
        endpointIds: page.flatMap((row) => row.streams.map(({ stream }) => stream.endpointId)),
        threadIds: page.flatMap((row) => row.agentThreadId ? [row.agentThreadId] : []),
      }),
    ])
    const labels = new Map(users.map((user) => [user.id, user.displayName]))
    const [rowContacts, latestDeliveries] = await Promise.all([
      conversationContacts(actor, page), loadCommsLatestDeliveries(prisma, latestMessages),
    ])
    const last = page.at(-1)
    return createApiResponse(CommsConversationListResponseSchema.parse({
      conversations: page.map((row) => commsConversationSummary(
        row,
        row.assignedUserId ? labels.get(row.assignedUserId) ?? null : null,
        { message: latestMessages.get(row.id) ?? null, delivery: latestDeliveries.get(row.id) ?? null },
        rowContacts.get(row.id) ?? null,
        commsConversationAutomation(row, automation,
          handlesEvery(row.streams.map(({ stream }) => stream.endpoint.grants))),
      )),
      ...(rows.length > 50 && last
        ? { nextCursor: encodeCommsConversationCursor(sort, last) } : {}),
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
    const [user, messagePage, latestMessages, lastInbound, automation] = await Promise.all([
      conversation.assignedUserId
        ? prisma.user.findUnique({
          where: { id: conversation.assignedUserId },
          select: { displayName: true },
        }) : null,
      loadCommsMessagePage(prisma, conversation.id),
      loadCommsLatestMessages(prisma, [conversation.id]),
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
    const latestDeliveries = await loadCommsLatestDeliveries(prisma, latestMessages)
    const now = new Date()
    const contactRef = (await conversationContacts(actor, [conversation])).get(conversation.id) ?? null
    // Opening the conversation's customer panel is one of the reads that
    // evaluates CRM evidence and asks the judge (suggestions.md §2).
    const contactRow = contactRef
      ? await prisma.commsContact.findUnique({ where: { id: contactRef.id } }) : null
    const scope = contactRow ? await resolveCommsConversationScope(prisma, actor) : null
    if (contactRow && !contactRow.mergedIntoId) await evaluateSuggestionsForContact(contacts, actor, contactRow)
    const contact = contactRow && scope
      ? (await loadContactSummaries(contacts, actor, [contactRow], scope)).get(contactRow.id) ?? null : null
    return createApiResponse(CommsConversationDetailSchema.parse({
      conversation: {
        ...commsConversationSummary(
          conversation, user?.displayName ?? null, {
            message: latestMessages.get(conversation.id) ?? null,
            delivery: latestDeliveries.get(conversation.id) ?? null,
          }, contactRef,
          commsConversationAutomation(conversation, automation, permissions.canClaim),
        ),
        sendFenceRevision: conversation.sendFenceRevision,
        permissions,
        // The window is the viewer's: a person, who may use Human Agent's
        // 7 days where the deployment holds it. Email has neither window nor limit.
        streams: conversation.streams.map(({ stream }) => ({
          id: stream.id,
          endpointId: stream.endpointId,
          subject: stream.subject,
          customerAddress: stream.customerAddress,
          identityId: stream.identityId,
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
        contact,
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
