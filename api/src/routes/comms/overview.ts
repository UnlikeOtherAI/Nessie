import { createMcpSecretResolver } from '@nessie/mcp-manage'
import {
  CommsAccountAttentionSchema,
  CommsAttentionCountSchema,
  CommsConversationCountsQuerySchema,
  CommsConversationCountsSchema,
  CommsOverviewLifecycleQuerySchema,
  CommsOverviewLifecycleSchema,
  CommsOverviewStagesSchema,
  CommsStageDirectoryEntrySchema,
  CommsOverviewQueueQuerySchema,
  CommsOverviewQueueSchema,
  CommsOverviewTeamQuerySchema,
  CommsOverviewTeamSchema,
  CommsOverviewTrendQuerySchema,
  CommsOverviewTrendSchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { countCommsAccountAttention, countCommsAttentionConversations } from '../../services/comms/account-attention.js'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import {
  countOpenCommsConversations,
  resolveCommsConversationScope,
} from '../../services/comms/conversation-query.js'
import { loadCommsOverviewQueue, loadCommsOverviewTeam } from '../../services/comms/overview.js'
import { createContactServiceDeps } from '../../services/comms/contacts/deps.js'
import { loadContactLabels } from '../../services/comms/contacts/read.js'
import {
  createCommsLifecycleReader,
  createCommsStagesReader,
  type CommsLifecycleReader,
  type CommsStagesReader,
} from '../../services/comms/overview-lifecycle.js'
import { isValidTimeZone, loadCommsOverviewTrend } from '../../services/comms/overview-trend.js'
import type { RouteDeps } from '../types.js'
import { deepCrmConnectionFor } from './customer-read.js'

/**
 * Counted summaries are shared by the Dashboard and visible Contacts counts.
 */
export const commsLifecycleReaderFor = (deps: RouteDeps): CommsLifecycleReader => createCommsLifecycleReader({
  prisma: deps.prisma,
  secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
  deepCrm: deepCrmConnectionFor(deps),
})

/** Labels share a separate metadata reader; counted summaries never hold it. */
export const commsStagesReaderFor = (deps: RouteDeps): CommsStagesReader => createCommsStagesReader({
  prisma: deps.prisma,
  secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
  deepCrm: deepCrmConnectionFor(deps),
})

/**
 * The Clients menu counts and the Dashboard's four reads
 * (docs/plans/2026-09-28-comms/dashboard.md §5). Scope is always the caller's
 * current entitlement inside the selected team; a different `teamId` answers 404.
 */
export const registerCommsOverviewRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  lifecycle: CommsLifecycleReader = commsLifecycleReaderFor(deps),
  stages: CommsStagesReader = commsStagesReaderFor(deps),
): void => {
  const { prisma } = deps
  // Queue rows name a contact as the Inbox does (contact-identities/surfaces.md §7).
  const contacts = createContactServiceDeps({
    sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
    personDisplays:deps.personDisplays,
    prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
  })

  const actorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const scopeFor = async (
    actor: NonNullable<ReturnType<typeof actorFor>>,
    reply: FastifyReply,
    teamId: string | undefined,
  ) => {
    const scope = await resolveCommsConversationScope(prisma, actor, teamId)
    if (!scope) sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    return scope
  }

  app.get('/api/comms/conversations/account-attention', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    return createApiResponse(CommsAccountAttentionSchema.parse(await countCommsAccountAttention(prisma, actor)))
  })

  // The section's one number, read from every screen: the route above's
  // authorization and clause, counted once per conversation.
  app.get('/api/comms/conversations/attention-count', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    return createApiResponse(CommsAttentionCountSchema.parse({
      count: await countCommsAttentionConversations(prisma, actor),
    }))
  })

  app.get('/api/comms/conversations/counts', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsConversationCountsQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply, query.teamId)
    if (!query || !scope) return reply
    return createApiResponse(CommsConversationCountsSchema.parse(
      await countOpenCommsConversations(prisma, scope, query.teamId),
    ))
  })

  app.get('/api/comms/overview/queue', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsOverviewQueueQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply, query.teamId)
    if (!actor || !query || !scope) return reply
    return createApiResponse(CommsOverviewQueueSchema.parse(
      // parseInput types the schema's input side; the defaults have applied.
      await loadCommsOverviewQueue(prisma, scope, {
        tab: query.tab ?? 'open', page: query.page ?? 1, teamId: query.teamId,
      }, (contactIds) => loadContactLabels(contacts, actor, contactIds),
      { actor, personDisplays: deps.personDisplays }),

    ))
  })

  app.get('/api/comms/overview/team', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsOverviewTeamQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply, query.teamId)
    if (!actor || !query || !scope) return reply
    return createApiResponse(CommsOverviewTeamSchema.parse(
      await loadCommsOverviewTeam(prisma, actor, scope, query.teamId, deps.uoaIdentityDirectory),
    ))
  })

  app.get('/api/comms/overview/trend', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsOverviewTrendQuerySchema, request.query, reply, 'query')
    if (!actor || !query) return reply
    if (!isValidTimeZone(query.tz)) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Unknown time zone')
    }
    const scope = await scopeFor(actor, reply, query.teamId)
    if (!scope) return reply
    return createApiResponse(CommsOverviewTrendSchema.parse(await loadCommsOverviewTrend(
      prisma, scope, { days: query.days, timeZone: query.tz, teamId: query.teamId },
    )))
  })

  app.get('/api/comms/overview/lifecycle', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsOverviewLifecycleQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply, query.teamId)
    if (!actor || !query || !scope) return reply
    return createApiResponse(CommsOverviewLifecycleSchema.parse(
      await lifecycle(actor, request.id, query.teamId),
    ))
  })

  app.get('/api/comms/overview/stages/:id', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(z.object({ id: z.string().uuid() }).strict(), request.params, reply, 'params')
    if (!actor || !params) return reply
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    if (!teamIds.includes(params.id)) return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    const authority = await prisma.commsCrmAuthority.findUnique({ where: {
      organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId: params.id },
    } })
    return createApiResponse(CommsStageDirectoryEntrySchema.parse({ authority,
      stages: authority ? await stages(actor, request.id, authority.teamId) : { state: 'not_configured' } }))
  })

  app.get('/api/comms/overview/stages', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsOverviewLifecycleQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply, query.teamId)
    if (!actor || !query || !scope) return reply
    return createApiResponse(CommsOverviewStagesSchema.parse(await stages(actor, request.id, query.teamId)))
  })
}
