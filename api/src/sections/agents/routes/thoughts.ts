import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import {
  CaptureThoughtBodySchema,
  LinkThoughtsBodySchema,
  RecordOutcomeBodySchema,
  RecordThoughtRecallSignalBodySchema,
  SearchThoughtsBodySchema,
} from '@nessie/schemas'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  createApiResponse,
  parseInput,
  parseRequest,
  sendAck,
  sendApiError,
  sendCreated,
} from '../../../platform/http.js'
import { getQueryEmbedding } from '../../../platform/search-embedding.js'
import type { AgentsSectionDeps } from '../deps.js'
import { checkThoughtAudienceAccess } from '../services/thought-audience-access.js'
import {
  resolveThoughtCaptureAudience,
  resolveThoughtOutputAudience,
} from '../services/thought-audiences.js'

const ThoughtParamsSchema = z.object({ thoughtId: z.string().min(1) })
const RecallParamsSchema = z.object({ recallId: z.string().min(1) })
const ExperienceStatsQuerySchema = z.object({ actorId: z.string().min(1).optional() })

export const registerThoughtRoutes = (
  app: FastifyInstance,
  deps: Pick<
    AgentsSectionDeps,
    'prisma' | 'requireActorContext' | 'requireUserActor' | 'sharedModelClient' | 'thoughtService'
  >,
): void => {
  const { prisma, requireActorContext, requireUserActor, thoughtService } = deps

  const requireThoughtService = (reply: FastifyReply) => {
    if (!thoughtService) {
      sendApiError(reply, 503, 'SERVICE_UNAVAILABLE', 'Memory service not configured')
      return null
    }
    return thoughtService
  }

  app.post('/thoughts', async (request, reply) => {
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
    const teamId = body.teamId
      ?? actorContext.actionContext.teamId
      ?? actorContext.tenant.teamId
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
    // The audience ids above come from the request body, so confirm the actor
    // actually belongs to the scope before writing a memory into it.
    const audienceDenied = await checkThoughtAudienceAccess(
      prisma,
      actorContext,
      captureAudience.audience,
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

    return sendCreated(reply, result)
  })

  app.post('/thoughts/search', async (request, reply) => {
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
        teamId:
          actorContext.tenant.teamId
          ?? actorContext.actionContext.teamId
          ?? null,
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

  app.put('/thoughts/:thoughtId/outcome', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest(
      { body: RecordOutcomeBodySchema, params: ThoughtParamsSchema },
      request,
      reply,
    )
    if (!parsed) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const { body, params: { thoughtId: id } } = parsed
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

    return sendAck(reply)
  })

  app.put('/thoughts/recalls/:recallId/signal', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest(
      { body: RecordThoughtRecallSignalBodySchema, params: RecallParamsSchema },
      request,
      reply,
    )
    if (!parsed) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const { body, params: { recallId: id } } = parsed
    const updated = await ts.recordRecallSignal({
      recallId: id,
      organizationId: actorContext.tenant.organizationId,
      requesterUserId: actorContext.actor.actorId,
      userSignal: body.userSignal,
    })

    if (!updated) {
      return sendApiError(reply, 404, 'THOUGHT_RECALL_NOT_FOUND', 'Thought recall not found')
    }

    return sendAck(reply)
  })

  app.post('/thoughts/:thoughtId/link', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest(
      { body: LinkThoughtsBodySchema, params: ThoughtParamsSchema },
      request,
      reply,
    )
    if (!parsed) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const { body, params: { thoughtId: id } } = parsed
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
      }),
      ts.verifyAccess({
        thoughtId: body.targetId,
        organizationId: actorContext.tenant.organizationId,
        requesterUserId: actorContext.actor.actorId,
        outputAudienceType: outputAudience.audience.audienceType,
        outputAudienceId: outputAudience.audience.audienceId,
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

    return sendCreated(reply, { linkId })
  })

  app.get('/experience/stats', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const ts = requireThoughtService(reply)
    if (!ts) return reply

    const query = parseInput(ExperienceStatsQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const actorId = query.actorId ?? null

    const stats = await ts.experienceStats(
      actorContext.tenant.organizationId,
      actorId,
    )

    return createApiResponse(stats)
  })
}
