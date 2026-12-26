import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import {
  deleteBudget,
  listBudgetStatuses,
  recomputeTokenLedgerCosts,
  setBudgetConfig,
} from '@nessie/runtime'
import {
  PaginationParamsSchema,
  LocalUsageBySchema,
  LocalUsagePeriodSchema,
  LocalUsageResponseSchema,
} from '@nessie/schemas'
import { listTeamsForOrganization, LedgerAgentModelCatalogError } from '@nessie/team-admin'
import {
  BudgetScopeIdSchema,
  BudgetScopeTypeSchema,
  BudgetStatusResponseSchema,
  SetBudgetBodySchema,
  SetPricingProfileBodySchema,
} from '../contracts/ops-budget.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { withBudgetScopeNames } from '../services/budget-scope-names.js'
import { organizationPersonNames } from '../services/organization-person-names.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import { getLocalUsage } from '../services/local-usage.js'
import {
  ensureModelServicePricing,
  syncModelServicePricing,
  type ModelServicePricingDeps,
} from '../services/model-service-pricing.js'
import { PricingProfileError } from '../services/pricing-profiles.js'
import {
  createPricingProfile,
  deletePricingProfile,
  getConnectorUsageSummary,
  getFileUsageSummary,
  getMonthlyEstimate,
  getRunOutcomeUsageSummary,
  getTokenUsageSummary,
  listPricingProfiles,
} from '../services/token-ledger.js'
import {
  clampRunTimingLimit,
  getRecentRunTimings,
  RunTimingQuerySchema,
} from '../services/run-timing-summary.js'
import type { RouteDeps } from './types.js'
import { registerStorageQuotaRoutes } from './storage-quotas.js'

/**
 * Local technical usage, estimates and prices are instance-operator records.
 * Local token and estimate budgets are private operational controls. Customer
 * financial caps use the UOA credit-budget relay.
 */
export const registerLedgerRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerStorageQuotaRoutes(app, deps)
  const { prisma, requireActorContext, requireSuperAdmin } = deps
  // Read when a route needs the model service, not at registration: the
  // routes that never reach it need no model configuration.
  const pricingDeps = (): ModelServicePricingDeps => ({
    config: deps.config.model,
    ledgerIdentity: deps.ledgerIdentity,
    ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}),
    prisma,
  })

  const sendPricingError = (reply: FastifyReply, error: unknown): boolean => {
    if (error instanceof PricingProfileError) {
      sendApiError(reply, error.httpStatus, error.code, error.message)
      return true
    }
    if (error instanceof LedgerAgentModelCatalogError) {
      sendApiError(reply, 503, error.code, error.message)
      return true
    }
    return false
  }

  // Private operator usage: what each team, agent or person used this week,
  // month or year, with another person's private agents folded into one row.
  // The published prices are refreshed first when an estimate would otherwise
  // be missing, so the page never shows $0.00 for work that cost money.
  app.get('/api/v1/billing-platform/ledger/usage', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const query = scalarQuery.parse(request.query)
    const by = LocalUsageBySchema.safeParse(query.by ?? 'team')
    const period = LocalUsagePeriodSchema.safeParse(query.period ?? 'month')
    if (!by.success || !period.success) {
      sendApiError(reply, 400, 'INVALID_INPUT', 'by must be team, agent or person; period week, month or year')
      return reply
    }

    await ensureModelServicePricing(pricingDeps(), actorContext)
    const usage = await getLocalUsage(prisma, {
      by: by.data,
      organizationId: actorContext.tenant.organizationId,
      period: period.data,
      viewerUserId: actorContext.actor.actorId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      personNames: organizationPersonNames(prisma, { organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant), uoaIdentity: actorContext.actionContext.uoaIdentity,
      }, deps.personDisplays),
      ...(by.data === 'team' ? { teamNames: new Map((await listTeamsForOrganization(prisma, {
        organizationId: actorContext.tenant.organizationId, selectedTeamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity, viewerUserId: actorContext.actor.actorId,
      }, { assuranceResolver: deps.uoaAssuranceResolver, uoaReadScope: requestUoaReadOf(actorContext) }))
        .map(team => [team.id as string, team.name])) } : {}),
    })
    return createApiResponse(LocalUsageResponseSchema.parse(usage))
  })

  app.get('/api/v1/billing-platform/ledger/tokens/summary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    await ensureModelServicePricing(pricingDeps(), actorContext)
    const query = scalarQuery.parse(request.query)
    const summary = await getTokenUsageSummary(prisma, actorContext.tenant.organizationId, {
      projectId: query['projectId'],
      // The selected team, always: a query naming another team is not honoured.
      teamId: selectedTeamIdOf(actorContext.tenant),
      channelId: query['channelId'],
      runId: query['runId'],
      agentId: query['agentId'],
      userId: query['userId'],
      actorId: query['actorId'],
      provider: query['provider'],
      model: query['model'],
      from: query['from'],
      to: query['to'],
      groupBy: query['groupBy'],
    })

    return createApiResponse(summary)
  })

  // Operator-only run stage-latency diagnostics: recent per-run wall-clock
  // breakdowns (queue wait / inference / tool) from worker `run.timing` events,
  // each with its `run.stages` record (queue, setup, every model call,
  // delivery). `runId` narrows to one run for the Run details Timing section.
  // Wall-clock only — no cost data (that stays with Ledger/UOA).
  app.get('/api/v1/billing-platform/ledger/runs/timing', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const query = parseInput(RunTimingQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const rows = await getRecentRunTimings(prisma, actorContext.tenant.organizationId, {
      limit: clampRunTimingLimit(query.limit),
      ...(query.runId ? { runId: query.runId } : {}),
    })

    return createApiResponse({ runs: rows })
  })

  // Operator-only: local token spend split by run outcome (completed/failed/
  // cancelled/…), so failed-run spend is visible and attributable. Local ops
  // telemetry only — never UOA customer credits.
  app.get('/api/v1/billing-platform/ledger/tokens/by-outcome', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    await ensureModelServicePricing(pricingDeps(), actorContext)
    const query = scalarQuery.parse(request.query)
    const summary = await getRunOutcomeUsageSummary(prisma, actorContext.tenant.organizationId, {
      from: query['from'],
      teamId: selectedTeamIdOf(actorContext.tenant),
      to: query['to'],
    })

    return createApiResponse(summary)
  })

  app.get('/api/v1/billing-platform/ledger/connectors/summary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const query = scalarQuery.parse(request.query)
    const summary = await getConnectorUsageSummary(prisma, actorContext.tenant.organizationId, {
      connectorType: query['connectorType'],
      agentId: query['agentId'],
      userId: query['userId'],
      channelId: query['channelId'],
      connectorId: query['connectorId'],
      from: query['from'],
      to: query['to'],
      groupBy: query['groupBy'],
      teamId: selectedTeamIdOf(actorContext.tenant),
    })

    return createApiResponse(summary)
  })

  app.get('/api/v1/billing-platform/ledger/files/summary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const query = scalarQuery.parse(request.query)
    const summary = await getFileUsageSummary(prisma, actorContext.tenant.organizationId, {
      from: query['from'],
      to: query['to'],
    })

    return createApiResponse(summary)
  })

  app.get('/api/v1/billing-platform/ledger/tokens/monthly-estimate', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    await ensureModelServicePricing(pricingDeps(), actorContext)
    const estimate = await getMonthlyEstimate(prisma, actorContext.tenant.organizationId)
    return createApiResponse(estimate)
  })

  app.get('/api/v1/billing-platform/ledger/tokens/pricing', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const query = parseInput(PaginationParamsSchema, request.query, reply)
    if (!query) return reply
    await ensureModelServicePricing(pricingDeps(), actorContext)
    const page = await listPricingProfiles(prisma, actorContext.tenant.organizationId, query)
    return createApiResponse(page.data, page.meta)
  })

  // Model pricing's "Update from the model service": read the published prices
  // now, as the owner, and value past usage that still has no estimate.
  app.post('/api/v1/billing-platform/ledger/tokens/pricing/sync', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    try {
      return createApiResponse(await syncModelServicePricing(pricingDeps(), actorContext))
    } catch (error) {
      if (sendPricingError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/billing-platform/ledger/tokens/pricing', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const body = parseInput(SetPricingProfileBodySchema, request.body, reply)
    if (!body) return reply

    try {
      const profile = await createPricingProfile(
        prisma,
        actorContext.tenant.organizationId,
        {
          provider: body.provider,
          modelPattern: body.modelPattern,
          currency: body.currency ?? undefined,
          source: body.source ?? 'manual',
          inputPerMillion: body.inputPerMillion ?? undefined,
          outputPerMillion: body.outputPerMillion ?? undefined,
          cachedInputPerMillion: body.cachedInputPerMillion ?? undefined,
          cachedOutputPerMillion: body.cachedOutputPerMillion ?? undefined,
          cacheReadPerMillion: body.cacheReadPerMillion ?? undefined,
          cacheWritePerMillion: body.cacheWritePerMillion ?? undefined,
        },
        actorContext,
      )
      return reply.code(201).send(createApiResponse(profile))
    } catch (error) {
      if (sendPricingError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/api/v1/billing-platform/ledger/tokens/pricing/:profileId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const { profileId } = routeParams(request.params, 'profileId')
    try {
      await deletePricingProfile(prisma, profileId, actorContext.tenant.organizationId, actorContext)
    } catch (error) {
      if (sendPricingError(reply, error)) return reply
      throw error
    }
    return reply.code(204).send()
  })

  // Value historical usage that was logged before pricing existed (those events
  // stay $0 because cost is computed at write time). Re-prices only still-null
  // events with the current pricing; already-priced rows are untouched.
  app.post('/api/v1/billing-platform/ledger/tokens/recompute-costs', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const result = await recomputeTokenLedgerCosts(prisma, actorContext.tenant.organizationId)
    return createApiResponse(result)
  })

  // Verify a budget scopeId belongs to the actor's organization before it can be
  // configured, so an owner cannot write a budget for another tenant's project/team.
  const budgetScopeBelongsToOrg = async (
    organizationId: string,
    scopeType: 'organization' | 'project' | 'team',
    scopeId: string,
  ): Promise<boolean> => {
    if (scopeType === 'organization') return scopeId === organizationId
    if (scopeType === 'project') {
      const project = await prisma.project.findFirst({
        where: { id: scopeId, organizationId, deletedAt: null },
        select: { id: true },
      })
      return Boolean(project)
    }
    const team = await prisma.team.findFirst({
      where: { id: scopeId, project: { organizationId } },
      select: { id: true },
    })
    return Boolean(team)
  }

  app.get('/api/v1/billing-platform/ledger/budgets', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const organizationId = actorContext.tenant.organizationId
    const statuses = await listBudgetStatuses(prisma, organizationId)
    const named = await withBudgetScopeNames(prisma, organizationId, statuses)
    return createApiResponse(BudgetStatusResponseSchema.array().parse(named))
  })

  app.put('/api/v1/billing-platform/ledger/budget', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const body = parseInput(SetBudgetBodySchema, request.body, reply)
    if (!body) return reply

    const organizationId = actorContext.tenant.organizationId
    if (!(await budgetScopeBelongsToOrg(organizationId, body.scopeType, body.scopeId))) {
      sendApiError(reply, 400, 'INVALID_SCOPE', 'Budget scope does not belong to this organization')
      return reply
    }

    const status = await setBudgetConfig(prisma, { organizationId, ...body })
    const [named] = await withBudgetScopeNames(prisma, organizationId, [status])
    return createApiResponse(BudgetStatusResponseSchema.parse(named))
  })

  app.delete('/api/v1/billing-platform/ledger/budget', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const query = scalarQuery.parse(request.query)
    const parsedScope = BudgetScopeTypeSchema.safeParse(query.scopeType)
    const parsedScopeId = BudgetScopeIdSchema.safeParse(query.scopeId)
    if (!parsedScope.success || !parsedScopeId.success) {
      sendApiError(reply, 400, 'INVALID_INPUT', 'scopeType and a valid scopeId (UUID) are required')
      return reply
    }

    const removed = await deleteBudget(
      prisma,
      actorContext.tenant.organizationId,
      parsedScope.data,
      parsedScopeId.data,
    )
    if (!removed) {
      sendApiError(reply, 404, 'NOT_FOUND', 'No budget configured for that scope')
      return reply
    }
    return reply.code(204).send()
  })
}
