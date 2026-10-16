import type { FastifyInstance } from 'fastify'
import {
  CommsAssigneeListResponseSchema,
  CommsClaimInputSchema,
  CommsConversationDetailSchema,
  CommsConversationListQuerySchema,
  CommsConversationListResponseSchema,
  CommsConversationPatchInputSchema,
  CommsConversationStageCountsQuerySchema,
  CommsConversationStageCountsSchema,
  CommsNoteInputSchema,
  type CommsLifecycleStage,
} from '@nessie/schemas'
import { appendCommsConversationNote, commsReplyLimit, commsReplyWindow } from '@nessie/team-admin'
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
import { loadCommsSenderList } from '../services/comms/sender-list.js'
import { commsConversationSummary } from '../services/comms/conversation-summary.js'
import { loadConversationContacts } from '../services/comms/conversation-contacts.js'
import { loadCommsUnreadCounts, markCommsConversationRead } from '../services/comms/conversation-reads.js'
import {
  commsContactsInStage,
  commsLifecycleStage,
  countOpenCommsConversationsByStage,
  loadCommsStageNames,
} from '../services/comms/conversation-stages.js'
import type { CommsLifecycleReader } from '../services/comms/overview-lifecycle.js'
import type { resolveCustomerProvider } from '../services/comms/customer-provider-resolution.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { loadCommsMessagePage } from '../services/comms/message-page.js'
import { commsConversationAutomation, loadCommsAutomationContext } from '../services/comms/automation.js'
import { conversationTranslationState } from '../services/comms/translation.js'
import { routeCommsRespondersByLanguage } from '../services/comms/language-routing.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import { createContactServiceDeps } from '../services/comms/contacts/deps.js'
import { loadContactSummaries } from '../services/comms/contacts/read.js'
import { evaluateSuggestionsForContact } from '../services/comms/contacts/suggestions.js'
import { loadCommsLatestDeliveries } from '../services/comms/latest-delivery.js'
import { loadCommsLatestMessages } from '../services/comms/message-preview.js'
import { deepCrmConnectionFor } from './comms/customer-read.js'
import { commsLifecycleReaderFor } from './comms/overview.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const AssigneesQuerySchema = z.object({ conversationId: z.string().uuid() }).strict()

/** A responder or manager grant on every stream: who may handle a conversation, as access.ts decides it. */
const handlesEvery = (grants: ReadonlyArray<ReadonlyArray<{ role: string }>>): boolean =>
  grants.every((forStream) => forStream.some((grant) => grant.role === 'responder' || grant.role === 'manager'))

export const registerCustomerCommsConversationRoutes = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireUserActor' | 'encryptionKeyRing'
    | 'parseHeaderValue' | 'allowedCorsOrigins' | 'isJsonContentType'
    | 'sharedModelClient' | 'deepCrmMcpIdentity'> & {
      config: Pick<RouteDeps['config'], 'mode'> & { integrations: { deepCrmMcpUrl: string } }
    },
  meta: CommsMetaRuntime | null = null,
  options: {
    /** The lifecycle reader the Dashboard and the menu share; one of its own when absent. */
    lifecycle?: CommsLifecycleReader
    /** The CRM a contact's record is read from; tests put a stub CRM here. */
    resolveProvider?: typeof resolveCustomerProvider
  } = {},
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const lifecycle = options.lifecycle ?? commsLifecycleReaderFor(deps)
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
    ...(options.resolveProvider ? { resolveProvider: options.resolveProvider } : {}),
  })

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
    let where = commsConversationWhere(scope, query)
    if (query.stage) {
      // A stage lives in the CRM: it narrows to the contacts it holds there,
      // among those the rest of the criteria reach.
      const contactIds = await commsContactsInStage(contacts, actor, where, query.stage)
      if (contactIds === 'unavailable') {
        return sendApiError(reply, 503, 'CRM_UNAVAILABLE', 'The CRM could not say which contacts are in this stage')
      }
      where = commsConversationWhere(scope, { ...query, contactIds })
    }
    const senderPage = query.groupBy ? await loadCommsSenderList(prisma, where, sort, query.cursor) : null
    const senderIds = senderPage?.groups.map((group) => group.anchorId)
    const rows = await prisma.commsConversation.findMany({
      where: senderIds ? { AND: [where, { id: { in: senderIds } }] }
        : cursor ? { AND: [where, commsConversationsAfter(cursor)] } : where,
      include: { streams: { include: { stream: { include: {
        endpoint: { select: {
          provider: true, roomChannelId: true,
          grants: { where: { userId: actor.actor.actorId }, select: { role: true } },
        } },
      } } } } },
      orderBy: commsConversationOrder(sort),
      take: 51,
    })

    const page = senderPage ? senderPage.groups.flatMap((group) => rows.filter((row) => row.id === group.anchorId))
      : rows.slice(0, 50)
    // Five queries for the page, whatever its size: the assignees' names, the
    // latest messages, the channels' responders, the runs in flight on its
    // threads and the viewer's unread messages.
    const [users, latestMessages, automation, unread] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: page.flatMap((row) => row.assignedUserId ? [row.assignedUserId] : []) } },
        select: { id: true, displayName: true },
      }),
      loadCommsLatestMessages(prisma, page.map((row) => row.id)),
      loadCommsAutomationContext(prisma, {
        endpointIds: page.flatMap((row) => row.streams.map(({ stream }) => stream.endpointId)),
        threadIds: page.flatMap((row) => row.agentThreadId ? [row.agentThreadId] : []),
      }),
      loadCommsUnreadCounts(prisma, senderPage?.groups.flatMap((group) => group.conversationIds)
        ?? page.map((row) => row.id), actor.actor.actorId),
    ])
    const labels = new Map(users.map((user) => [user.id, user.displayName]))
    // The contacts' records and the team's stage names are both CRM reads,
    // taken side by side; one team's names serve every row. The replies'
    // ticks are a database read beside them.
    const [rowContacts, stageNames, latestDeliveries] = await Promise.all([
      loadConversationContacts(contacts, actor, page),
      page.length === 0 ? new Map<string, Map<string, CommsLifecycleStage>>()
        : loadCommsStageNames(lifecycle, actor, request.id, scope.teamIds),
      loadCommsLatestDeliveries(prisma, latestMessages),
    ])
    const last = page.at(-1)
    return createApiResponse(CommsConversationListResponseSchema.parse({
      conversations: page.map((row) => {
        const contact = rowContacts.get(row.id) ?? null
        const group = senderPage?.groups.find((item) => item.anchorId === row.id)
        return { ...commsConversationSummary(
          row,
          row.assignedUserId ? labels.get(row.assignedUserId) ?? null : null,
          { message: latestMessages.get(row.id) ?? null, delivery: latestDeliveries.get(row.id) ?? null },
          contact,
          commsConversationAutomation(row, automation,
            handlesEvery(row.streams.map(({ stream }) => stream.endpoint.grants))),
          {
            unreadCount: group ? group.conversationIds.reduce((sum, id) => sum + (unread.get(id) ?? 0), 0)
              : unread.get(row.id) ?? 0,
            lifecycle: contact ? commsLifecycleStage(stageNames.get(contact.teamId), contact.stage) : null,
          },
        ), ...(group ? { senderIdentityId: group.identityId, conversationCount: group.conversationIds.length,
          endpointCount: group.endpointIds.length, latestMessageAt: group.latestMessageAt?.toISOString() ?? null,
          oldestNeedsReplyAt: group.oldestNeedsReplyAt?.toISOString() ?? null } : {}) }
      }),
      ...(senderPage?.nextCursor ? { nextCursor: senderPage.nextCursor } : {}),
      ...(!senderPage && rows.length > 50 && last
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
    const teamId = conversation.streams[0]?.stream.endpoint.teamId
    // Opening the conversation is a person reading it (this route answers
    // people only). The marker is written before the messages are read, so it
    // covers nothing this read could miss.
    await markCommsConversationRead(prisma, conversation.id, actor.actor.actorId)
    const [user, messagePage, latestMessages, lastInbound, automation, unread, translation] = await Promise.all([
      conversation.assignedUserId
        ? prisma.user.findUnique({
          where: { id: conversation.assignedUserId },
          select: { displayName: true },
        }) : null,
      loadCommsMessagePage(prisma, conversation),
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
      loadCommsUnreadCounts(prisma, [conversation.id], actor.actor.actorId),
      teamId ? conversationTranslationState(prisma, {
        conversationId: conversation.id,
        teamId,
        userId: actor.actor.actorId,
      }) : Promise.resolve({
        mode: 'inherit' as const,
        targetLanguage: null,
        active: false,
        available: false,
      }),
    ])
    const lastInboundAt = new Map(lastInbound.map((row) => [row.streamId, row._max.occurredAt]))
    const latestDeliveries = await loadCommsLatestDeliveries(prisma, latestMessages)
    const now = new Date()
    const contactRef = (await loadConversationContacts(contacts, actor, [conversation])).get(conversation.id) ?? null
    // Opening the conversation's customer panel is one of the reads that
    // evaluates CRM evidence and asks the judge (suggestions.md §2).
    const contactRow = contactRef
      ? await prisma.commsContact.findUnique({ where: { id: contactRef.id } }) : null
    const scope = contactRow ? await resolveCommsConversationScope(prisma, actor) : null
    if (contactRow && !contactRow.mergedIntoId) await evaluateSuggestionsForContact(contacts, actor, contactRow)
    const contact = contactRow && scope
      ? (await loadContactSummaries(contacts, actor, [contactRow], scope)).get(contactRow.id) ?? null : null
    const clientLanguagePolicy = contactRow
      ? await prisma.commsContactLanguagePolicy.findUnique({ where: { contactId: contactRow.id } })
      : null
    const stageNames = contactRef?.stage
      ? await loadCommsStageNames(lifecycle, actor, request.id, [contactRef.teamId]) : null
    return createApiResponse(CommsConversationDetailSchema.parse({
      conversation: {
        ...commsConversationSummary(
          conversation, user?.displayName ?? null, {
            message: latestMessages.get(conversation.id) ?? null,
            delivery: latestDeliveries.get(conversation.id) ?? null,
          }, contactRef,
          commsConversationAutomation(conversation, automation, permissions.canClaim),
          {
            unreadCount: unread.get(conversation.id) ?? 0,
            lifecycle: contactRef ? commsLifecycleStage(stageNames?.get(contactRef.teamId), contactRef.stage) : null,
          },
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
      translation,
      clientLanguagePolicy: clientLanguagePolicy ? {
        languages: clientLanguagePolicy.languages,
        preferredLanguage: clientLanguagePolicy.preferredLanguage,
        handling: clientLanguagePolicy.handling,
        revision: clientLanguagePolicy.revision,
      } : null,
      ...(messagePage.nextCursor ? { nextMessagesCursor: messagePage.nextCursor } : {}),
    }))
  })

  // The Inbox menu's Lifecycle rows: open conversations per stage of their
  // contact, counted as the list filters them (conversation-stages.ts).
  app.get('/api/comms/conversations/stage-counts', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const query = parseInput(CommsConversationStageCountsQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const scope = await resolveCommsConversationScope(prisma, actor, query.teamId)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    return createApiResponse(CommsConversationStageCountsSchema.parse(
      await countOpenCommsConversationsByStage(contacts, actor, scope, query.teamId),
    ))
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
    const routed = teamIds.length === 1 ? await routeCommsRespondersByLanguage(prisma, {
      users,
      teamId: teamIds[0]!,
      identityIds: access.conversation.streams.flatMap(
        ({ stream }) => stream.identityId ? [stream.identityId] : [],
      ),
    }) : []
    return createApiResponse(CommsAssigneeListResponseSchema.parse({ assignees: routed }))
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
    const note = await prisma.$transaction(tx => appendCommsConversationNote(tx, {
      conversationId: params.id, body: input.body, authorUserId: actor.actor.actorId,
    }))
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
    const claimTeamIds = [...new Set(access.conversation.streams.map(
      ({ stream }) => stream.endpoint.teamId,
    ))]
    const claimEligible = claimTeamIds.length === 1
      ? await routeCommsRespondersByLanguage(prisma, {
        users: [{ id: actor.actor.actorId }],
        teamId: claimTeamIds[0]!,
        identityIds: access.conversation.streams.flatMap(
          ({ stream }) => stream.identityId ? [stream.identityId] : [],
        ),
      }) : []
    if (claimEligible.length === 0) {
      return sendApiError(reply, 409, 'ASSIGNEE_LANGUAGE_REQUIRED',
        'This client requires an operator who speaks one of their languages.')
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
      const routed = teamIds.length === 1 ? await routeCommsRespondersByLanguage(prisma, {
        users: eligible,
        teamId: teamIds[0]!,
        identityIds: access.conversation.streams.flatMap(
          ({ stream }) => stream.identityId ? [stream.identityId] : [],
        ),
      }) : []
      if (!routed.some((user) => user.id === input.assignedUserId)) {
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
