import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolvePageLimit } from '@nessie/schemas'
import { ledgerAgentModelCatalogRequestHeaders, LedgerAgentModelCatalogError } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  DeploymentModelCatalogQuerySchema,
  DeploymentModelRecordSchema,
  SetDeploymentModelEnabledBodySchema,
  SetDeploymentModelsEnabledBodySchema,
  SetDeploymentModelsEnabledResultSchema,
} from '../contracts/inference-model-catalog.js'
import {
  TeamModelCatalogError,
  listTeamModelCatalog,
  setTeamModelEnabled,
  setTeamModelsEnabled,
} from '../services/team-inference-model-catalog.js'
import type { PrismaClient as WidenedPrismaClient } from '../services/inference-control-plane-core.js'
import type { RouteDeps } from './types.js'

const sendTeamModelCatalogError = (reply: FastifyReply, error: unknown): boolean => {
  if (error instanceof LedgerAgentModelCatalogError) {
    sendApiError(reply, 503, error.code, error.message)
    return true
  }
  if (error instanceof TeamModelCatalogError) {
    const status = error.code === 'TEAM_MODEL_CATALOG_TEAM_NOT_FOUND' ? 404 : 400
    sendApiError(reply, status, error.code, error.message)
    return true
  }
  return false
}

export function registerTeamModelCatalogRoutes(
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireOrgAdmin' | 'config' | 'ledgerIdentity'>,
): void {
  const { prisma, requireActorContext, requireOrgAdmin } = deps
  /**
   * Team availability is a product setting layered under the organisation's
   * deployment policy. `listTeamModelCatalog` verifies both the team's tenant
   * and the live Ledger pair set before any local decision is read or written.
   */
  const teamModelCatalogueInput = async (
    actorContext: AuthorizedActionContext,
    teamId: string,
  ) => ({
    config: deps.config.model,
    ...(process.env.LEDGER_PUBLIC_URL
      ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
      : {}),
    organizationId: actorContext.tenant.organizationId,
    requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
      actorContext,
      ledgerIdentity: deps.ledgerIdentity,
    }),
    teamId,
  })
  const widenedPrisma = prisma as WidenedPrismaClient

  app.get('/api/v1/inference/teams/:teamId/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const query = parseInput(DeploymentModelCatalogQuerySchema, request.query, reply)
    if (!query) return reply
    const { teamId } = routeParams(request.params, 'teamId')

    try {
      const page = await listTeamModelCatalog(widenedPrisma, {
        ...(await teamModelCatalogueInput(actorContext, teamId)),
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
      if (sendTeamModelCatalogError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/api/v1/inference/teams/:teamId/model-catalog', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(SetDeploymentModelEnabledBodySchema, request.body, reply)
    if (!body) return reply
    const { teamId } = routeParams(request.params, 'teamId')

    try {
      const record = await setTeamModelEnabled(widenedPrisma, actorContext, {
        ...(await teamModelCatalogueInput(actorContext, teamId)),
        enabled: body.enabled,
        model: body.model,
        provider: body.provider,
      })
      return createApiResponse(DeploymentModelRecordSchema.parse(record))
    } catch (error) {
      if (sendTeamModelCatalogError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/api/v1/inference/teams/:teamId/model-catalog/bulk', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(SetDeploymentModelsEnabledBodySchema, request.body, reply)
    if (!body) return reply
    const { teamId } = routeParams(request.params, 'teamId')

    try {
      const result = await setTeamModelsEnabled(widenedPrisma, actorContext, {
        ...(await teamModelCatalogueInput(actorContext, teamId)),
        enabled: body.enabled,
        limit: 1,
        ...(body.model ? { model: body.model } : {}),
        ...(body.provider ? { provider: body.provider } : {}),
      })
      return createApiResponse(SetDeploymentModelsEnabledResultSchema.parse(result))
    } catch (error) {
      if (sendTeamModelCatalogError(reply, error)) return reply
      throw error
    }
  })
}
