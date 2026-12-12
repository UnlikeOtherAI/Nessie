import type { FastifyInstance, FastifyReply } from 'fastify'
import type { ModelConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolvePageLimit } from '@nessie/schemas'
import {
  ledgerAgentModelCatalogRequestHeaders,
  LedgerAgentModelCatalogError,
} from '@nessie/team-admin'
import { z } from 'zod'

import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseRequest, sendApiError } from '../../../platform/http.js'
import {
  DeploymentModelCatalogQuerySchema,
  DeploymentModelRecordSchema,
  InferenceModelTestResultSchema,
  SetDeploymentModelEnabledBodySchema,
  SetDeploymentModelsEnabledBodySchema,
  SetDeploymentModelsEnabledResultSchema,
  TestInferenceModelBodySchema,
} from '../contracts/inference-model-catalog.js'
import type { InferenceSectionDeps } from '../deps.js'
import type { PrismaClient as WidenedPrismaClient } from '../services/inference-control-plane-core.js'
import {
  DeploymentModelError,
  listDeploymentModelCatalog,
  setDeploymentModelEnabled,
  setDeploymentModelsEnabled,
} from '../services/inference-model-catalog.js'
import { runInferenceModelTest } from '../services/inference-model-test.js'
import {
  listTeamModelCatalog,
  setTeamModelEnabled,
  setTeamModelsEnabled,
  TeamModelCatalogError,
} from '../services/team-inference-model-catalog.js'

export type InferenceModelCatalogDeps = Pick<
  InferenceSectionDeps,
  'ledgerIdentity' | 'prisma' | 'requireActorContext' | 'requireOrgAdmin' | 'requireOwner'
> & {
  config: ModelConfig
}

const TeamIdParamsSchema = z.object({ teamId: NonEmptyStringSchema })

const sendCatalogueError = (reply: FastifyReply, error: unknown): boolean => {
  if (error instanceof LedgerAgentModelCatalogError) {
    sendApiError(reply, 503, error.code, error.message)
    return true
  }
  if (error instanceof DeploymentModelError) {
    sendApiError(reply, 400, error.code, error.message)
    return true
  }
  if (error instanceof TeamModelCatalogError) {
    const status = error.code === 'TEAM_MODEL_CATALOG_TEAM_NOT_FOUND' ? 404 : 400
    sendApiError(reply, status, error.code, error.message)
    return true
  }
  return false
}

/**
 * Organisation and team model catalogue routes, mounted under `/api/v1/inference`.
 */
export const registerInferenceModelCatalogRoutes = (
  app: FastifyInstance,
  deps: InferenceModelCatalogDeps,
): void => {
  const { config, ledgerIdentity, prisma, requireActorContext, requireOrgAdmin, requireOwner } = deps
  const widenedPrisma = prisma as WidenedPrismaClient

  const catalogueInput = async (actorContext: AuthorizedActionContext) => ({
    config,
    ...(process.env.LEDGER_PUBLIC_URL
      ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
      : {}),
    organizationId: actorContext.tenant.organizationId,
    requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
      actorContext,
      ledgerIdentity,
    }),
  })

  // ─── Organisation model catalogue ───────────────────────────────────────
  app.get('/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ query: DeploymentModelCatalogQuerySchema }, request, reply)
    if (!parsed) return reply

    try {
      const page = await listDeploymentModelCatalog(widenedPrisma, {
        ...(await catalogueInput(actorContext)),
        ...(parsed.query.cursor ? { cursor: parsed.query.cursor } : {}),
        ...(parsed.query.direction ? { direction: parsed.query.direction } : {}),
        limit: resolvePageLimit(parsed.query.limit),
        ...(parsed.query.model ? { model: parsed.query.model } : {}),
        ...(parsed.query.provider ? { provider: parsed.query.provider } : {}),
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

  app.patch('/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ body: SetDeploymentModelEnabledBodySchema }, request, reply)
    if (!parsed) return reply

    try {
      const record = await setDeploymentModelEnabled(widenedPrisma, actorContext, {
        ...(await catalogueInput(actorContext)),
        enabled: parsed.body.enabled,
        model: parsed.body.model,
        provider: parsed.body.provider,
      })
      return createApiResponse(DeploymentModelRecordSchema.parse(record))
    } catch (error) {
      if (sendCatalogueError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/model-catalog/bulk', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ body: SetDeploymentModelsEnabledBodySchema }, request, reply)
    if (!parsed) return reply

    try {
      const result = await setDeploymentModelsEnabled(widenedPrisma, actorContext, {
        ...(await catalogueInput(actorContext)),
        enabled: parsed.body.enabled,
        ...(parsed.body.model ? { model: parsed.body.model } : {}),
        ...(parsed.body.provider ? { provider: parsed.body.provider } : {}),
      })
      return createApiResponse(SetDeploymentModelsEnabledResultSchema.parse(result))
    } catch (error) {
      if (sendCatalogueError(reply, error)) return reply
      throw error
    }
  })

  app.post('/models/test', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ body: TestInferenceModelBodySchema }, request, reply)
    if (!parsed) return reply

    const result = await runInferenceModelTest({
      actorContext,
      config,
      ledgerIdentity,
      logger: app.log,
      model: parsed.body.model,
      prisma,
      provider: parsed.body.provider,
    })
    return createApiResponse(InferenceModelTestResultSchema.parse(result))
  })

  // ─── Team-scoped model catalogue ────────────────────────────────────────
  app.get('/teams/:teamId/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOrgAdmin(actorContext, reply)) return reply

    const parsed = parseRequest(
      { params: TeamIdParamsSchema, query: DeploymentModelCatalogQuerySchema },
      request,
      reply,
    )
    if (!parsed) return reply

    try {
      const page = await listTeamModelCatalog(widenedPrisma, {
        ...(await catalogueInput(actorContext)),
        teamId: parsed.params.teamId,
        ...(parsed.query.cursor ? { cursor: parsed.query.cursor } : {}),
        ...(parsed.query.direction ? { direction: parsed.query.direction } : {}),
        limit: resolvePageLimit(parsed.query.limit),
        ...(parsed.query.model ? { model: parsed.query.model } : {}),
        ...(parsed.query.provider ? { provider: parsed.query.provider } : {}),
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

  app.patch('/teams/:teamId/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOrgAdmin(actorContext, reply)) return reply

    const parsed = parseRequest(
      { body: SetDeploymentModelEnabledBodySchema, params: TeamIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    try {
      const record = await setTeamModelEnabled(widenedPrisma, actorContext, {
        ...(await catalogueInput(actorContext)),
        enabled: parsed.body.enabled,
        model: parsed.body.model,
        provider: parsed.body.provider,
        teamId: parsed.params.teamId,
      })
      return createApiResponse(DeploymentModelRecordSchema.parse(record))
    } catch (error) {
      if (sendCatalogueError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/teams/:teamId/model-catalog/bulk', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOrgAdmin(actorContext, reply)) return reply

    const parsed = parseRequest(
      { body: SetDeploymentModelsEnabledBodySchema, params: TeamIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    try {
      const result = await setTeamModelsEnabled(widenedPrisma, actorContext, {
        ...(await catalogueInput(actorContext)),
        enabled: parsed.body.enabled,
        limit: 1,
        ...(parsed.body.model ? { model: parsed.body.model } : {}),
        ...(parsed.body.provider ? { provider: parsed.body.provider } : {}),
        teamId: parsed.params.teamId,
      })
      return createApiResponse(SetDeploymentModelsEnabledResultSchema.parse(result))
    } catch (error) {
      if (sendCatalogueError(reply, error)) return reply
      throw error
    }
  })
}
