import type { FastifyInstance } from 'fastify'
import { enqueueQueueJob, selectedTeamIdOf } from '@nessie/db'
import {
  COMMS_ENDPOINT_SYNC_TOPIC,
  CommsAssigneeListResponseSchema,
  CommsClaimInputSchema,
  CommsConversationListQuerySchema,
  CommsConversationListResponseSchema,
  CommsConversationPatchInputSchema,
  CommsConversationStageCountsQuerySchema,
  CommsConversationStageCountsSchema,
  CommsNoteInputSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { PRIVATE_OUTBOX_PREFIX, teamScope } from '@nessie/team-admin'
import {
  eligibleCommsResponders,
  loadCommsConversationAccess,
} from '../services/comms/access.js'
import {
  resolveCommsConversationScope,
} from '../services/comms/conversation-query.js'
import {
  addCommsConversationNote,
  claimCommsConversation,
  CommsConversationChangeError,
  updateCommsConversation,
} from '../services/comms/conversation-changes.js'
import { loadCommsConversationDetail } from '../services/comms/conversation-detail.js'
import { loadCommsConversationList } from '../services/comms/conversation-list.js'
import { markCommsConversationRead } from '../services/comms/conversation-reads.js'
import {
  countOpenCommsConversationsByStage,
} from '../services/comms/conversation-stages.js'
import type { CommsStagesReader } from '../services/comms/overview-lifecycle.js'
import type { resolveCustomerProvider } from '../services/comms/customer-provider-resolution.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { routeCommsRespondersByLanguage } from '../services/comms/language-routing.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import { createContactServiceDeps } from '../services/comms/contacts/deps.js'
import { deepCrmConnectionFor } from './comms/customer-read.js'
import { commsStagesReaderFor } from './comms/overview.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const AssigneesQuerySchema = z.object({ conversationId: z.string().uuid() }).strict()

export const registerCustomerCommsConversationRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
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
    sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
    personDisplays:deps.personDisplays,
    prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
    ...(options.resolveProvider ? { resolveProvider: options.resolveProvider } : {}),
  })

  app.get('/api/v1/comms/conversations', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const query = parseInput(CommsConversationListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    if (actor.tenant.teamId && !query.cursor) {
      const staleBefore = new Date(Date.now() - 60_000)
      void prisma.commsEndpoint.findMany({
        where: {
          organizationId: actor.tenant.organizationId,
          teamId: actor.tenant.teamId,
          provider: 'email',
          status: 'active',
          externalAccountId: { startsWith: PRIVATE_OUTBOX_PREFIX },
          personalOwnerUserId: { not: null },
          streams: { some: {} },
          OR: [{ lastReconciledAt: null }, { lastReconciledAt: { lt: staleBefore } }],
        },
        select: { id: true },
      }).then(async (endpoints) => {
        const bucket = Math.floor(Date.now() / 60_000)
        for (const endpoint of endpoints) {
          await enqueueQueueJob(prisma, {
            topic: COMMS_ENDPOINT_SYNC_TOPIC,
            payload: { endpointId: endpoint.id, reconcile: true },
            idempotencyKey: `comms-endpoint-sync:${endpoint.id}:inbox:${bucket}`,
          })
        }
      }).catch(() => {})
    }
    const result = await loadCommsConversationList({
      prisma, contacts, stages, actor, requestId: request.id,
      query: { ...query, view: query.view ?? 'all', sort: query.sort ?? 'waiting' },
    })
    if (result.state === 'invalid_cursor') return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid conversation cursor')
    if (result.state === 'not_found') return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    if (result.state === 'lifecycle_unavailable') return sendApiError(reply, 503, 'LIFECYCLE_UNAVAILABLE', 'Lifecycle grouping is unavailable')
    if (result.state === 'crm_unavailable') {
      return sendApiError(reply, 503, 'CRM_UNAVAILABLE', 'The CRM could not say which contacts are in this stage')
    }
    return createApiResponse(CommsConversationListResponseSchema.parse(result.value))
  })

  app.get('/api/v1/comms/conversations/:id', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    // A person's read covers only messages the reader could see.
    await markCommsConversationRead(prisma, access.conversation.id, actor.actor.actorId)
    return createApiResponse(await loadCommsConversationDetail({
      prisma, actor, access, contacts, stages, requestId: request.id, humanAgentTag, evaluateSuggestions: true,
    }))
  })

  // The Inbox menu's Lifecycle rows: open conversations per stage of their
  // contact, counted as the list filters them (conversation-stages.ts).
  app.get('/api/v1/comms/conversations/stage-counts', async (request, reply) => {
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

  app.get('/api/v1/comms/assignees', async (request, reply) => {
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
    const users = await eligibleCommsResponders(prisma, actor, teamIds, endpointIds, deps.uoaIdentityDirectory)
    const routed = teamIds.length === 1 ? await routeCommsRespondersByLanguage(prisma, {
      users,
      teamId: teamIds[0]!,
      identityIds: access.conversation.streams.flatMap(
        ({ stream }) => stream.identityId ? [stream.identityId] : [],
      ),
    }) : []
    return createApiResponse(CommsAssigneeListResponseSchema.parse({ assignees: routed }))
  })

  /** A refusal the shared change service named, answered as the inbox always has. */
  const sendChangeError = (reply: Parameters<typeof sendApiError>[0], error: unknown) => {
    if (!(error instanceof CommsConversationChangeError)) throw error
    return sendApiError(reply, error.status, error.code, error.message)
  }

  // Content-free team invalidation: never broadcast restricted conversationIds to whole team.
  const announceComms = (actor: NonNullable<ReturnType<typeof actorFor>>) => {
    const teamId = selectedTeamIdOf(actor.tenant)
    if (!teamId) return
    void deps.realtimeHub.publishWs([teamScope(actor.tenant.organizationId, teamId)], {
      event: 'comms.updated', data: {},
    }).catch(() => {})
  }

  app.post('/api/v1/comms/conversations/:id/notes', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsNoteInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      const note = await addCommsConversationNote(prisma, actor, params.id, input.body, input.idempotencyKey)
      announceComms(actor)
      return createApiResponse(note)
    } catch (error) { return sendChangeError(reply, error) }
  })

  app.post('/api/v1/comms/conversations/:id/claim', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsClaimInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      const claimed = await claimCommsConversation(prisma, actor, params.id, input.expectedRevision)
      announceComms(actor)
      return createApiResponse(claimed)
    } catch (error) { return sendChangeError(reply, error) }
  })

  app.patch('/api/v1/comms/conversations/:id', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsConversationPatchInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      const updated = await updateCommsConversation(prisma, actor, params.id, input, deps.uoaIdentityDirectory)
      announceComms(actor)
      return createApiResponse(updated)
    } catch (error) { return sendChangeError(reply, error) }
  })
}
