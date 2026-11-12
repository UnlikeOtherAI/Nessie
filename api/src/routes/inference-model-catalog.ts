import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ModelConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { ModelCustomerPricesRequestSchema, ModelCustomerPricesSchema, resolvePageLimit } from '@nessie/schemas'
import type { LedgerIdentityService } from '@nessie/runtime'
import {
  ledgerAgentModelCatalogRequestHeaders,
  LedgerAgentModelCatalogError,
} from '@nessie/team-admin'

import {
  DeploymentModelCatalogQuerySchema,
  DeploymentModelRecordSchema,
  InferenceModelTestResultSchema,
  SetDeploymentModelEnabledBodySchema,
  SetDeploymentModelsEnabledBodySchema,
  SetDeploymentModelsEnabledResultSchema,
  TestInferenceModelBodySchema,
} from '../contracts/inference-model-catalog.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveRuntimeSourceRevision } from '../lib/runtime-source-revision.js'
import {
  DeploymentModelError,
  listDeploymentModelCatalog,
  setDeploymentModelEnabled,
  setDeploymentModelsEnabled,
} from '../services/inference-model-catalog.js'
import { runInferenceModelTest } from '../services/inference-model-test.js'
import type { PrismaClient as WidenedPrismaClient } from '../services/inference-control-plane-core.js'
import { createUoaBillingClient, UoaBillingError, type UoaBillingClientDeps } from '../services/uoa-billing-client.js'
import { readModelCustomerPrices } from '../services/model-customer-pricing.js'
import { registerToolGroupEvaluationRoutes } from './tool-group-evaluation.js'
import type { ToolGroupEvaluationDeps } from '../services/tool-group-evaluation.js'
import { getCompiledToolGroupEvaluationSuites } from '../services/tool-group-evaluation-compiled-suites.js'

/**
 * The owner-facing model catalogue: what this deployment can run, what is
 * switched on, and whether a given pair actually answers.
 *
 * Separate from `inference-control-plane.ts` because it answers a different
 * question with a different source. That module administers the organisation's
 * own authored rows; this one reads **Ledger's live catalogue** and folds those
 * rows in. Every route here carries `requireActorContext` + `requireOrgAdmin`, the
 * same gate the control plane uses.
 */

export type InferenceModelCatalogRouteHelpers = {
  config: ModelConfig
  assuranceResolver?: UoaBillingClientDeps['assuranceResolver']
  ledgerIdentity: LedgerIdentityService | null
  authorize: ToolGroupEvaluationDeps['authorize']
  prisma: PrismaClient
  requireActorContext: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => AuthorizedActionContext | null
  requireOrgAdmin: (actorContext: AuthorizedActionContext, reply: FastifyReply) => boolean
}

/**
 * A catalogue that cannot be read is said plainly rather than guessed at: the
 * page renders the refusal instead of a list that might no longer be true.
 */
const sendCatalogueError = (reply: FastifyReply, error: unknown): boolean => {
  if (error instanceof LedgerAgentModelCatalogError) {
    sendApiError(reply, 503, error.code, error.message)
    return true
  }
  if (error instanceof DeploymentModelError) {
    sendApiError(reply, 400, error.code, error.message)
    return true
  }
  return false
}

export const registerInferenceModelCatalogRoutes = (
  app: FastifyInstance,
  helpers: InferenceModelCatalogRouteHelpers,
): void => {
  const { config, ledgerIdentity, prisma, requireActorContext, requireOrgAdmin } = helpers
  const widenedPrisma = prisma as WidenedPrismaClient
  registerToolGroupEvaluationRoutes(app, { ...helpers, sourceRevision: resolveRuntimeSourceRevision(),
    suites: getCompiledToolGroupEvaluationSuites })

  const catalogueInput = async (actorContext: AuthorizedActionContext) => ({
    config,
    ...(process.env.LEDGER_PUBLIC_URL
      ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
      : {}),
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
      actorContext,
      ledgerIdentity,
    }),
  })

  app.post('/api/inference/model-prices', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOrgAdmin(actorContext, reply)) return reply
    const body = parseInput(ModelCustomerPricesRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      const prices = await readModelCustomerPrices(await catalogueInput(actorContext),
        await createUoaBillingClient(prisma, actorContext, { assuranceResolver: helpers.assuranceResolver }),
        body.models)
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(ModelCustomerPricesSchema.parse(prices))
    } catch (error) {
      if (error instanceof UoaBillingError) {
        sendApiError(reply, error.statusCode, error.code, error.message)
        return reply
      }
      if (sendCatalogueError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/inference/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const query = parseInput(DeploymentModelCatalogQuerySchema, request.query, reply)
    if (!query) return reply

    try {
      const page = await listDeploymentModelCatalog(widenedPrisma, {
        ...(await catalogueInput(actorContext)),
        ...(query.cursor ? { cursor: query.cursor } : {}),
        ...(query.direction ? { direction: query.direction } : {}),
        limit: resolvePageLimit(query.limit),
        ...(query.model ? { model: query.model } : {}),
        ...(query.provider ? { provider: query.provider } : {}),
      })
      return createApiResponse(
        DeploymentModelRecordSchema.array().parse(page.data),
        page.meta,
      )
    } catch (error) {
      if (sendCatalogueError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/api/inference/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(SetDeploymentModelEnabledBodySchema, request.body, reply)
    if (!body) return reply

    try {
      const record = await setDeploymentModelEnabled(widenedPrisma, actorContext, {
        ...(await catalogueInput(actorContext)),
        enabled: body.enabled,
        model: body.model,
        provider: body.provider,
      })
      return createApiResponse(DeploymentModelRecordSchema.parse(record))
    } catch (error) {
      if (sendCatalogueError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/api/inference/model-catalog/bulk', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(SetDeploymentModelsEnabledBodySchema, request.body, reply)
    if (!body) return reply

    try {
      const result = await setDeploymentModelsEnabled(widenedPrisma, actorContext, {
        ...(await catalogueInput(actorContext)),
        enabled: body.enabled,
        ...(body.model ? { model: body.model } : {}),
        ...(body.provider ? { provider: body.provider } : {}),
      })
      return createApiResponse(SetDeploymentModelsEnabledResultSchema.parse(result))
    } catch (error) {
      if (sendCatalogueError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/inference/models/test', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(TestInferenceModelBodySchema, request.body, reply)
    if (!body) return reply

    // A refusal by the provider is a *result*, not an error status: the page
    // renders the provider's own words beside the pair that produced them, so
    // an owner can tell a bad key from a retired model from a timeout.
    const result = await runInferenceModelTest({
      actorContext,
      config,
      ledgerIdentity,
      logger: app.log,
      model: body.model,
      prisma,
      provider: body.provider,
    })
    return createApiResponse(InferenceModelTestResultSchema.parse(result))
  })
}
