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
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  eligibleCommsResponders,
  loadCommsConversationAccess,
} from '../services/comms/access.js'
import {
  COMMS_INBOX_ORDER,
  commsConversationWhere,
  resolveCommsConversationScope,
} from '../services/comms/conversation-query.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { loadCommsMessagePage } from '../services/comms/message-page.js'
import { createContactServiceDeps } from '../services/comms/contacts/deps.js'
import { loadContactLabels, loadContactSummaries } from '../services/comms/contacts/read.js'
import { evaluateSuggestionsForContact } from '../services/comms/contacts/suggestions.js'
import { commsCustomerSeed } from '../services/comms/overview.js'
import { deepCrmConnectionFor } from './comms/customer-read.js'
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

type ConversationWithStreams = Prisma.CommsConversationGetPayload<{
  include: { streams: { include: { stream: true } } }
}>

/** The conversation's contact, derived through its first stream's identity. */
type ConversationContact = { id: string; label: string } | null

const summary = (
  conversation: ConversationWithStreams,
  assignedUserLabel: string | null,
  contact: ConversationContact,
) => ({
  id: conversation.id,
  topic: conversation.topic,
  state: conversation.state,
  endpointId: conversation.streams[0]!.stream.endpointId,
  customerLabel: contact?.label ?? conversation.streams[0]!.stream.customerAddress,
  contactId: contact?.id ?? null,
  customerSeed: contact?.id ?? commsCustomerSeed(conversation.streams[0]!.stream.customerAddress),
  assignedUserId: conversation.assignedUserId,
  assignedUserLabel,
  latestMessageAt: conversation.latestMessageAt?.toISOString() ?? null,
  oldestNeedsReplyAt: conversation.oldestNeedsReplyAt?.toISOString() ?? null,
  resolutionOutcome: conversation.resolutionOutcome,
  revision: conversation.revision,
})

export const registerCustomerCommsConversationRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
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
  /** Each conversation's contact, by its first stream's identity. */
  const conversationContacts = async (
    actor: NonNullable<ReturnType<typeof actorFor>>,
    rows: ConversationWithStreams[],
  ): Promise<Map<string, ConversationContact>> => {
    const identityIds = rows.flatMap((row) => row.streams[0]?.stream.identityId ?? [])
    const identities = identityIds.length === 0 ? [] : await prisma.commsContactIdentity.findMany({
      where: { id: { in: identityIds } }, select: { id: true, contactId: true },
    })
    const contactOf = new Map(identities.map((identity) => [identity.id, identity.contactId]))
    const labels = await loadContactLabels(contacts, actor, [...new Set(contactOf.values())])
    return new Map(rows.map((row) => {
      const contactId = contactOf.get(row.streams[0]?.stream.identityId ?? '')
      return [row.id, contactId ? { id: contactId, label: labels.get(contactId) ?? '' } : null]
    }))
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
    const scope = await resolveCommsConversationScope(prisma, actor, query.teamId)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    const conditions: Prisma.CommsConversationWhereInput[] = [
      commsConversationWhere(scope, query),
    ]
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
      where: { AND: conditions },
      include: { streams: { include: { stream: true }, orderBy: { streamId: 'asc' } } },
      orderBy: COMMS_INBOX_ORDER,
      take: 51,
    })

    const page = rows.slice(0, 50)
    const users = await prisma.user.findMany({
      where: { id: { in: page.flatMap((row) => row.assignedUserId ? [row.assignedUserId] : []) } },
      select: { id: true, displayName: true },
    })
    const labels = new Map(users.map((user) => [user.id, user.displayName]))
    const rowContacts = await conversationContacts(actor, page)
    return createApiResponse(CommsConversationListResponseSchema.parse({
      conversations: page.map((row) =>
        summary(row, row.assignedUserId ? labels.get(row.assignedUserId) ?? null : null,
          rowContacts.get(row.id) ?? null)),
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
    const [user, messagePage] = await Promise.all([
      conversation.assignedUserId
        ? prisma.user.findUnique({
          where: { id: conversation.assignedUserId },
          select: { displayName: true },
        }) : null,
      loadCommsMessagePage(prisma, conversation.id),
    ])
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
        ...summary(conversation, user?.displayName ?? null, contactRef),
        sendFenceRevision: conversation.sendFenceRevision,
        permissions,
        streams: conversation.streams.map(({ stream }) => ({
          id: stream.id,
          endpointId: stream.endpointId,
          subject: stream.subject,
          customerAddress: stream.customerAddress,
          identityId: stream.identityId,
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
          automationPausedAt: new Date(),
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
