import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import {
  CaptureThoughtBodySchema,
  isAdminActor,
  LinkThoughtsBodySchema,
  RecordOutcomeBodySchema,
  RecordThoughtRecallOutcomeBodySchema,
  RecordThoughtRecallSignalBodySchema,
  SearchThoughtsBodySchema,
} from '@nessie/schemas'
import { attributionFromActorContext } from '@nessie/runtime'
import { acknowledge, createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { checkThoughtAudienceAccess } from '../services/thought-audience-access.js'
import {
  resolveThoughtCaptureAudience,
  resolveThoughtOutputAudience,
} from '../services/thought-audiences.js'
import { getQueryEmbedding } from '../services/search-query-embedding.js'
import type { RouteDeps } from './types.js'

export const registerThoughtRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireSuperAdmin, requireUserActor, thoughtService } = deps

  const requireThoughtService = (reply: FastifyReply) => {
    if (!thoughtService) {
      sendApiError(reply, 503, 'SERVICE_UNAVAILABLE', 'Memory service not configured')
      return null
    }
    return thoughtService
  }

  app.post('/api/v1/agents/thoughts', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(CaptureThoughtBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const projectId = body.projectId ?? actorContext.tenant.projectId
    // The selected team, never a team the body names: a memory is filed in
    // the team it was written from (docs/standards/team-model.md).
    const teamId = actorContext.tenant.teamId
    const channelId = body.channelId
      ?? actorContext.actionContext.channelId
      ?? actorContext.tenant.channelId
      ?? undefined
    const captureAudience = resolveThoughtCaptureAudience(actorContext, {
      audienceType: body.audienceType,
      visibility: body.visibility,
      projectId,
      teamId,
      channelId,
    })
    if (!captureAudience.audience) {
      return sendApiError(reply, 400, 'INVALID_MEMORY_AUDIENCE', captureAudience.error)
    }
    if (['team', 'organization', 'project'].includes(captureAudience.audience.audienceType)
      && (actorContext.actor.actorType === 'agent' || actorContext.actionContext.agentId
        || actorContext.actionContext.agentCredentialId)) {
      return sendApiError(reply, 403, 'MEMORY_WRITE_DENIED', 'Use memory_save to nominate a team practice.')
    }
    // The audience ids above come from the request body, so confirm the actor
    // actually belongs to the scope before writing a memory into it.
    const audienceDenied = await checkThoughtAudienceAccess(
      prisma,
      actorContext,
      captureAudience.audience,
      { projectId },
    )
    if (audienceDenied) {
      return sendApiError(
        reply,
        403,
        audienceDenied,
        'You do not have access to the requested memory audience',
      )
    }

    const result = await ts.capture({
      content: body.content,
      ownerId: actorContext.actor.actorId,
      ownerType: actorContext.actor.actorType,
      audienceType: captureAudience.audience.audienceType,
      audienceId: captureAudience.audience.audienceId,
      organizationId: actorContext.tenant.organizationId,
      projectId,
      teamId,
      channelId,
      threadId: body.threadId ?? undefined,
      userId: captureAudience.audience.audienceType === 'user'
        ? captureAudience.audience.audienceId
        : undefined,
      visibility: captureAudience.audience.visibility,
      sensitivityTier: body.sensitivityTier,
      importance: body.importance,
      sessionId: actorContext.actionContext.sessionId,
      taskId: actorContext.actionContext.taskId,
      runId: undefined,
      agentId: actorContext.actionContext.agentId,
      actorId: actorContext.actor.actorId,
      actorType: actorContext.actor.actorType,
      requestId: actorContext.actionContext.requestId,
      correlationId: actorContext.actionContext.correlationId,
      systemComponent: 'memory-capture',
    })

    return reply.code(201).send(createApiResponse(result))
  })

  app.post('/api/v1/agents/thoughts/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const body = parseInput(SearchThoughtsBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const outputAudience = resolveThoughtOutputAudience(actorContext)
    if (!outputAudience.audience) {
      return sendApiError(reply, 400, 'INVALID_MEMORY_AUDIENCE', outputAudience.error)
    }

    try {
      const queryEmbedding = body.mode === 'lexical'
        ? undefined
        : await getQueryEmbedding(
            deps.sharedModelClient,
            body.query,
            attributionFromActorContext(actorContext, {
              systemComponent: 'memory-search',
            }),
          )
      const results = await ts.search({
        query: body.query,
        ...(queryEmbedding !== undefined ? { queryEmbedding } : {}),
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
        outputAudienceType: outputAudience.audience.audienceType,
        outputAudienceId: outputAudience.audience.audienceId,
        threshold: body.threshold,
        limit: body.limit,
        includeReasoning: body.includeReasoning,
        mode: body.mode,
        sessionId: actorContext.actionContext.sessionId,
        channelId:
          actorContext.actionContext.channelId ?? actorContext.tenant.channelId,
        projectId: actorContext.tenant.projectId ?? null,
        // Only the selected team's memories, whatever their audience: the
        // team is admitted inside the search query, before the limit, so a
        // memory of another team is never ranked, marked accessed or logged.
        teamId: actorContext.tenant.teamId ?? null,
        threadId: actorContext.actionContext.threadId ?? null,
        taskId: actorContext.actionContext.taskId ?? null,
        agentId: actorContext.actionContext.agentId ?? null,
        actorId: actorContext.actor.actorId,
        actorType: actorContext.actor.actorType,
        requestId: actorContext.actionContext.requestId,
        correlationId: actorContext.actionContext.correlationId ?? null,
        systemComponent: 'memory-search',
      })
      return createApiResponse(results)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Search failed'
      return sendApiError(reply, 502, 'SEARCH_FAILED', msg)
    }
  })

  app.put('/api/v1/agents/thoughts/:id/outcome', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const body = parseInput(RecordOutcomeBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const { id } = routeParams(request.params, 'id')
    const outputAudience = resolveThoughtOutputAudience(actorContext)
    if (!outputAudience.audience) {
      return sendApiError(reply, 400, 'INVALID_MEMORY_AUDIENCE', outputAudience.error)
    }

    const hasAccess = await ts.verifyAccess({
      thoughtId: id,
      organizationId: actorContext.tenant.organizationId,
      requesterUserId: actorContext.actor.actorId,
      outputAudienceType: outputAudience.audience.audienceType,
      outputAudienceId: outputAudience.audience.audienceId,
      teamId: actorContext.tenant.teamId ?? null,
    })
    if (!hasAccess) {
      return sendApiError(reply, 404, 'THOUGHT_NOT_FOUND', 'Thought not found')
    }

    await ts.recordOutcome({
      thoughtId: id,
      organizationId: actorContext.tenant.organizationId,
      outcome: body.outcome,
      outcomeNotes: body.outcomeNotes,
      actorType: actorContext.actor.actorType,
      actorId: actorContext.actor.actorId,
    })

    return acknowledge()
  })

  app.put('/api/v1/agents/thoughts/recalls/:id/signal', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const body = parseInput(RecordThoughtRecallSignalBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const { id } = routeParams(request.params, 'id')
    const updated = await ts.recordRecallSignal({
      recallId: id,
      organizationId: actorContext.tenant.organizationId,
      requesterUserId: actorContext.actor.actorId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userSignal: body.userSignal,
    })

    if (!updated) {
      return sendApiError(reply, 404, 'THOUGHT_RECALL_NOT_FOUND', 'Thought recall not found')
    }

    return acknowledge()
  })

  // A verifier's verdict on one memory a run applied (docs/standards/agent-memories.md
  // → "Use"). Platform super-admin only: the learning evaluation harness signs in
  // as one; an ordinary member's evidence is their next turn or a reaction.
  app.put('/api/v1/agents/thoughts/recalls/:id/outcome', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply
    const body = parseInput(RecordThoughtRecallOutcomeBodySchema, request.body, reply)
    if (!body) return reply
    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const { id } = routeParams(request.params, 'id')
    const decided = await ts.recordRecallOutcome({
      reportAs: actorContext,
      organizationId: actorContext.tenant.organizationId,
      outcome: body.outcome,
      source: 'verifier',
      target: { recallId: id },
    })
    // Nothing decided: no such applied row in this organisation, or it
    // already has a verdict (first source wins).
    if (decided.length === 0) {
      return sendApiError(reply, 409, 'THOUGHT_RECALL_NOT_DECIDABLE',
        'No applied memory without an outcome has this recall id')
    }
    return acknowledge()
  })

  app.post('/api/v1/agents/thoughts/:id/link', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const body = parseInput(LinkThoughtsBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const { id } = routeParams(request.params, 'id')
    const outputAudience = resolveThoughtOutputAudience(actorContext)
    if (!outputAudience.audience) {
      return sendApiError(reply, 400, 'INVALID_MEMORY_AUDIENCE', outputAudience.error)
    }

    // Verify both source and target are readable in the caller's current audience.
    const [sourceOk, targetOk] = await Promise.all([
      ts.verifyAccess({
        thoughtId: id,
        organizationId: actorContext.tenant.organizationId,
        requesterUserId: actorContext.actor.actorId,
        outputAudienceType: outputAudience.audience.audienceType,
        outputAudienceId: outputAudience.audience.audienceId,
        teamId: actorContext.tenant.teamId ?? null,
      }),
      ts.verifyAccess({
        thoughtId: body.targetId,
        organizationId: actorContext.tenant.organizationId,
        requesterUserId: actorContext.actor.actorId,
        outputAudienceType: outputAudience.audience.audienceType,
        outputAudienceId: outputAudience.audience.audienceId,
        teamId: actorContext.tenant.teamId ?? null,
      }),
    ])
    if (!sourceOk || !targetOk) {
      return sendApiError(reply, 404, 'THOUGHT_NOT_FOUND', 'Thought not found')
    }

    const linkId = await ts.link({
      sourceId: id,
      targetId: body.targetId,
      organizationId: actorContext.tenant.organizationId,
      relation: body.relation,
      metadata: body.metadata,
      actorType: actorContext.actor.actorType,
      actorId: actorContext.actor.actorId,
    })

    if (!linkId) {
      return createApiResponse({ linkId: null, alreadyExists: true })
    }

    return reply.code(201).send(createApiResponse({ linkId }))
  })

  app.get('/api/v1/agents/experience/stats', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const requestedActorId = scalarQuery.parse(request.query).actorId ?? null
    if (
      requestedActorId
      && requestedActorId !== actorContext.actor.actorId
      && !isAdminActor(actorContext)
      && !(await deps.isAgentAccessibleToActor(actorContext, requestedActorId))
    ) {
      sendApiError(reply, 404, 'ACTOR_NOT_FOUND', 'Actor not found')
      return reply
    }

    const stats = await ts.experienceStats(
      actorContext.tenant.organizationId,
      requestedActorId,
      selectedTeamIdOf(actorContext.tenant),
      actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : undefined,
    )

    return createApiResponse(stats)
  })
}
