import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { ToolGroupEvaluationSelectorSchema, ToolGroupEvaluationTrialParamsSchema,
  ToolGroupEvaluationCampaignCreateSchema, ToolGroupEvaluationCampaignParamsSchema,
  ToolGroupEvaluationCampaignListQuerySchema,
  ToolGroupEvaluationReconcileBodySchema,
  ToolGroupEvaluationCampaignPrepareSchema,
  ToolGroupEvaluationCampaignTrialSchema, ToolGroupEvaluationCampaignTrialParamsSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import { AgentModelSelectionError, LedgerAgentModelCatalogError } from '@nessie/team-admin'
import { isCreditsExhaustedError, isRequesterIdentityRefusal, LedgerIdentityError } from '@nessie/runtime'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { getToolGroupEvaluationResult, readToolGroupEvaluationManifest, runToolGroupEvaluation,
  type ToolGroupEvaluationDeps } from '../services/tool-group-evaluation.js'
import { ToolGroupEvaluationError } from '../services/tool-group-evaluation-authority.js'
import { listToolGroupEvaluationSuites, createToolGroupEvaluationCampaign, getToolGroupEvaluationCampaign,
  listToolGroupEvaluationCampaigns,
  runToolGroupEvaluationCampaignTrial, getToolGroupEvaluationAttempt } from '../services/tool-group-evaluation-campaigns.js'
import { reconcileToolGroupEvaluation } from '../services/tool-group-evaluation-reconciliation.js'
import { prepareToolGroupEvaluationCampaign } from '../services/tool-group-campaign-funding.js'

type Helpers = ToolGroupEvaluationDeps & {
  requireActorContext: (request: FastifyRequest, reply: FastifyReply) => AuthorizedActionContext | null
  requireOrgAdmin: (actor: AuthorizedActionContext, reply: FastifyReply) => boolean
}

export const registerToolGroupEvaluationRoutes = (app: FastifyInstance, helpers: Helpers): void => {
  const admit = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = helpers.requireActorContext(request, reply)
    if (!actor || !helpers.requireOrgAdmin(actor, reply)) return null
    if (request.authenticatedWith !== 'session' || actor.actor.actorType !== 'user') {
      sendApiError(reply, 403, 'EVALUATION_SESSION_REQUIRED', 'Use your own signed-in administrator session.')
      return null
    }
    reply.header('Cache-Control', 'private, no-store')
    return actor
  }
  app.get('/api/v1/inference/tool-group-evaluations/suites', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    return respond(reply, () => listToolGroupEvaluationSuites(helpers, actor))
  })
  app.post('/api/v1/inference/tool-group-evaluations/campaigns', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    const body = parseInput(ToolGroupEvaluationCampaignCreateSchema, request.body, reply)
    if (!body) return reply
    return respond(reply, () => createToolGroupEvaluationCampaign(helpers, actor, body))
  })
  app.get('/api/v1/inference/tool-group-evaluations/campaigns', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    const query = parseInput(ToolGroupEvaluationCampaignListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    return respond(reply, () => listToolGroupEvaluationCampaigns(helpers, actor, query),
      page => createApiResponse(page.data, page.meta))
  })
  app.get('/api/v1/inference/tool-group-evaluations/campaigns/:campaignId', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    const params = parseInput(ToolGroupEvaluationCampaignParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    return respond(reply, () => getToolGroupEvaluationCampaign(helpers, actor, params.campaignId))
  })
  app.post('/api/v1/inference/tool-group-evaluations/campaigns/:campaignId/prepare', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    const params = parseInput(ToolGroupEvaluationCampaignParamsSchema, request.params, reply, 'params')
    const body = parseInput(ToolGroupEvaluationCampaignPrepareSchema, request.body, reply)
    if (!params || !body) return reply
    return respond(reply, () => prepareToolGroupEvaluationCampaign(helpers, actor, params.campaignId))
  })
  app.post('/api/v1/inference/tool-group-evaluations/campaigns/:campaignId/trials', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    const params = parseInput(ToolGroupEvaluationCampaignParamsSchema, request.params, reply, 'params')
    const body = parseInput(ToolGroupEvaluationCampaignTrialSchema, request.body, reply)
    if (!params || !body) return reply
    return respond(reply, () => runToolGroupEvaluationCampaignTrial(helpers, actor, params.campaignId, body))
  })
  app.get('/api/v1/inference/tool-group-evaluations/campaigns/:campaignId/trials/:trialId', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    const params = parseInput(ToolGroupEvaluationCampaignTrialParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    return respond(reply, () => getToolGroupEvaluationAttempt(helpers, actor, params.campaignId, params.trialId))
  })
  app.post('/api/v1/inference/tool-group-evaluations/campaigns/:campaignId/trials/:trialId/reconcile',
    async (request, reply) => {
      const actor = admit(request, reply)
      if (!actor) return reply
      const params = parseInput(ToolGroupEvaluationCampaignTrialParamsSchema, request.params, reply, 'params')
      const body = parseInput(ToolGroupEvaluationReconcileBodySchema, request.body, reply)
      if (!params || !body) return reply
      return respond(reply, () => reconcileToolGroupEvaluation(helpers, actor, params, body))
    })
  app.post('/api/v1/inference/tool-group-evaluations/trials/:trialId/reconcile', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    const params = parseInput(ToolGroupEvaluationTrialParamsSchema, request.params, reply, 'params')
    const body = parseInput(ToolGroupEvaluationReconcileBodySchema, request.body, reply)
    if (!params || !body) return reply
    return respond(reply, () => reconcileToolGroupEvaluation(helpers, actor, params, body))
  })
  const respond = async <T>(reply: FastifyReply, operation: () => Promise<T>,
    format: (value: T) => unknown = value => createApiResponse(value)) => {
    try { return format(await operation()) } catch (error) {
      if (error instanceof ToolGroupEvaluationError) {
        return sendApiError(reply, error.statusCode, error.code, error.message)
      }
      if (error instanceof LedgerAgentModelCatalogError || error instanceof AgentModelSelectionError) {
        const status = error instanceof LedgerAgentModelCatalogError && error.code !== 'LEDGER_AGENT_MODEL_NOT_AVAILABLE'
          ? 503 : 400
        return sendApiError(reply, status, error.code, error.message)
      }
      if (isCreditsExhaustedError(error)) return sendApiError(reply, 402, 'CREDITS_EXHAUSTED', 'The team needs credits.')
      if (isRequesterIdentityRefusal(error)) {
        return sendApiError(reply, 403, 'EVALUATION_SESSION_REQUIRED', 'Sign in again to verify your team access.')
      }
      if (error instanceof LedgerIdentityError) {
        return sendApiError(reply, 503, 'EVALUATION_BILLING_UNAVAILABLE', 'Team billing could not be verified.')
      }
      throw error
    }
  }
  app.get('/api/v1/inference/tool-group-evaluations/manifest', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    return respond(reply, () => readToolGroupEvaluationManifest(helpers, actor))
  })
  app.post('/api/v1/inference/tool-group-evaluations/trials', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    const body = parseInput(ToolGroupEvaluationSelectorSchema, request.body, reply)
    if (!body) return reply
    return respond(reply, () => runToolGroupEvaluation(helpers, actor, body))
  })
  app.get('/api/v1/inference/tool-group-evaluations/trials/:trialId', async (request, reply) => {
    const actor = admit(request, reply)
    if (!actor) return reply
    const params = parseInput(ToolGroupEvaluationTrialParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    return respond(reply, () => getToolGroupEvaluationResult(helpers, actor, params.trialId))
  })
}
