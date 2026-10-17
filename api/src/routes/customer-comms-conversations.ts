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
} from '@nessie/schemas'
import { appendCommsConversationNote, commsReplyLimit, commsReplyWindow } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  eligibleCommsResponders,
  loadCommsConversationAccess,
} from '../services/comms/access.js'
import {
  resolveCommsConversationScope,
} from '../services/comms/conversation-query.js'
import { loadCommsConversationList } from '../services/comms/conversation-list.js'
import { commsConversationSummary } from '../services/comms/conversation-summary.js'
import { loadConversationContacts } from '../services/comms/conversation-contacts.js'
import { loadCommsUnreadCounts, markCommsConversationRead } from '../services/comms/conversation-reads.js'
import {
  commsLifecycleStage,
  countOpenCommsConversationsByStage,
  loadCommsStageNames,
} from '../services/comms/conversation-stages.js'
import type { CommsStagesReader } from '../services/comms/overview-lifecycle.js'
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
import { loadCommsTeamPeople } from '../services/comms/live-people.js'
import { deepCrmConnectionFor } from './comms/customer-read.js'
import { commsStagesReaderFor } from './comms/overview.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const AssigneesQuerySchema = z.object({ conversationId: z.string().uuid() }).strict()

export const registerCustomerCommsConversationRoutes = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireUserActor' | 'encryptionKeyRing'
    | 'parseHeaderValue' | 'allowedCorsOrigins' | 'isJsonContentType'
    | 'sharedModelClient' | 'deepCrmMcpIdentity'> & {
      config: Pick<RouteDeps['config'], 'mode'> & { integrations: { deepCrmMcpUrl: string } }
    },
  meta: CommsMetaRuntime | null = null,
  options: {
    /** Metadata shared with navigation; never invokes the Dashboard's stage counts. */
    stages?: CommsStagesReader
    /** The CRM a contact's record is read from; tests put a stub CRM here. */
    resolveProvider?: typeof resolveCustomerProvider
  } = {},
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const stages = options.stages ?? commsStagesReaderFor(deps)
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
    const result = await loadCommsConversationList({
      prisma, contacts, stages, actor, requestId: request.id,
      query: { ...query, view: query.view ?? 'all', sort: query.sort ?? 'waiting' },
    })
    if (result.state === 'invalid_cursor') return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid conversation cursor')
    if (result.state === 'not_found') return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    if (result.state === 'crm_unavailable') {
      return sendApiError(reply, 503, 'CRM_UNAVAILABLE', 'The CRM could not say which contacts are in this stage')
    }
    return createApiResponse(CommsConversationListResponseSchema.parse(result.value))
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
    const [teamPeople, messagePage, latestMessages, lastInbound, automation, unread, translation] = await Promise.all([
      loadCommsTeamPeople(prisma, actor, conversation.streams.map(({ stream }) => stream.endpoint.teamId)),
      loadCommsMessagePage(prisma, conversation, actor),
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
      ? await loadCommsStageNames(stages, actor, request.id, [contactRef.teamId]) : null
    const summaryTeamId = [...conversation.streams]
      .sort((left, right) => left.streamId.localeCompare(right.streamId))[0]?.stream.endpoint.teamId
    return createApiResponse(CommsConversationDetailSchema.parse({
      conversation: {
        ...commsConversationSummary(
          conversation,
          conversation.assignedUserId && summaryTeamId
            ? teamPeople.get(summaryTeamId)?.get(conversation.assignedUserId)?.displayName ?? null : null, {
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
