import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import {
  deleteBudget,
  listBudgetStatuses,
  recomputeTokenLedgerCosts,
  setBudgetConfig,
} from '@nessie/runtime'
import {
  LocalUsageBySchema,
  LocalUsagePeriodSchema,
  LocalUsageResponseSchema,
} from '@nessie/schemas'
import { LedgerAgentModelCatalogError } from '@nessie/team-admin'

import {
  createApiResponse,
  parseInput,
  parseRequest,
  sendApiError,
  sendCreated,
  sendNoContent,
} from '../../../platform/http.js'
import {
  clampRunTimingLimit,
  getRecentRunTimings,
} from '../../../services/run-timing-summary.js'
import {
  BudgetScopeIdSchema,
  BudgetScopeTypeSchema,
  BudgetStatusResponseSchema,
  SetBudgetBodySchema,
  SetPricingProfileBodySchema,
} from '../contracts/ops-budget.js'
import type { BillingPlatformSectionDeps } from '../deps.js'
import { withBudgetScopeNames } from '../services/budget-scope-names.js'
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

const LocalUsageQuerySchema = z.object({
  by: LocalUsageBySchema.optional(),
  period: LocalUsagePeriodSchema.optional(),
})

const DateRangeQuerySchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
})

const TokenSummaryQuerySchema = DateRangeQuerySchema.extend({
  actorId: z.string().optional(),
  agentId: z.string().optional(),
  channelId: z.string().optional(),
  groupBy: z.string().optional(),
  model: z.string().optional(),
  projectId: z.string().optional(),
  provider: z.string().optional(),
  runId: z.string().optional(),
  teamId: z.string().optional(),
  userId: z.string().optional(),
})

const RunTimingQuerySchema = z.object({
  limit: z.string().optional(),
})

const ConnectorSummaryQuerySchema = DateRangeQuerySchema.extend({
  agentId: z.string().optional(),
  channelId: z.string().optional(),
  connectorId: z.string().optional(),
  connectorType: z.string().optional(),
  groupBy: z.string().optional(),
  userId: z.string().optional(),
})

const PricingProfileParamsSchema = z.object({
  profileId: z.string().min(1),
})

const DeleteBudgetQuerySchema = z.object({
  scopeId: BudgetScopeIdSchema,
  scopeType: BudgetScopeTypeSchema,
})

/**
 * The owner's local usage, estimates, prices and budgets — Admin › Usage and
 * limits, Advanced › Telemetry and Advanced › Model pricing. Every route is
 * owner-only, and none of it is the billing service's credits, which have
 * their own page and never render beside these figures.
 */
export const registerLedgerRoutes = (
  app: FastifyInstance,
  deps: Pick<
    BillingPlatformSectionDeps,
    'config' | 'ledgerIdentity' | 'prisma' | 'requireActorContext' | 'requireOwner'
  >,
): void => {
  const { prisma, requireActorContext, requireOwner } = deps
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

  // Usage and limits: what each team, agent or person used this week, month
  // or year, named, with another person's private agents folded into one row.
  // The published prices are refreshed first when an estimate would otherwise
  // be missing, so the page never shows $0.00 for work that cost money.
  app.get('/ledger/usage', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const query = parseInput(LocalUsageQuerySchema, request.query, reply, 'query')
    if (!query) return reply

    await ensureModelServicePricing(pricingDeps(), actorContext)
    const usage = await getLocalUsage(prisma, {
      by: query.by ?? 'team',
      organizationId: actorContext.tenant.organizationId,
      period: query.period ?? 'month',
      viewerUserId: actorContext.actor.actorId,
    })
    return createApiResponse(LocalUsageResponseSchema.parse(usage))
  })

  app.get('/ledger/tokens/summary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const query = parseInput(TokenSummaryQuerySchema, request.query, reply, 'query')
    if (!query) return reply

    await ensureModelServicePricing(pricingDeps(), actorContext)
    const summary = await getTokenUsageSummary(prisma, actorContext.tenant.organizationId, query)

    return createApiResponse(summary)
  })

  // Owner-only run stage-latency diagnostics: recent per-run wall-clock
  // breakdowns (queue wait / inference / tool) from worker `run.timing` events.
  // Wall-clock only — no cost data (that stays with Ledger/UOA).
  app.get('/ledger/runs/timing', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const query = parseInput(RunTimingQuerySchema, request.query, reply, 'query')
    if (!query) return reply

    const rows = await getRecentRunTimings(
      prisma,
      actorContext.tenant.organizationId,
      clampRunTimingLimit(query.limit),
    )

    return createApiResponse({ runs: rows })
  })

  // Owner-only: local token spend split by run outcome (completed/failed/
  // cancelled/…), so failed-run spend is visible and attributable. Local ops
  // telemetry only — never UOA customer credits.
  app.get('/ledger/tokens/by-outcome', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const query = parseInput(DateRangeQuerySchema, request.query, reply, 'query')
    if (!query) return reply

    const summary = await getRunOutcomeUsageSummary(
      prisma,
      actorContext.tenant.organizationId,
      query,
    )

    return createApiResponse(summary)
  })

  app.get('/ledger/connectors/summary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const query = parseInput(ConnectorSummaryQuerySchema, request.query, reply, 'query')
    if (!query) return reply

    const summary = await getConnectorUsageSummary(
      prisma,
      actorContext.tenant.organizationId,
      query,
    )

    return createApiResponse(summary)
  })

  app.get('/ledger/files/summary', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const query = parseInput(DateRangeQuerySchema, request.query, reply, 'query')
    if (!query) return reply

    const summary = await getFileUsageSummary(prisma, actorContext.tenant.organizationId, query)

    return createApiResponse(summary)
  })

  app.get('/ledger/tokens/monthly-estimate', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const estimate = await getMonthlyEstimate(prisma, actorContext.tenant.organizationId)
    return createApiResponse(estimate)
  })

  app.get('/ledger/tokens/pricing', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    await ensureModelServicePricing(pricingDeps(), actorContext)
    const profiles = await listPricingProfiles(prisma, actorContext.tenant.organizationId)
    return createApiResponse(profiles)
  })

  // Model pricing's "Update from the model service": read the published prices
  // now, as the owner, and value past usage that still has no estimate.
  app.post('/ledger/tokens/pricing/sync', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    try {
      return createApiResponse(await syncModelServicePricing(pricingDeps(), actorContext))
    } catch (error) {
      if (sendPricingError(reply, error)) return reply
      throw error
    }
  })

  app.post('/ledger/tokens/pricing', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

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
      return sendCreated(reply, profile)
    } catch (error) {
      if (sendPricingError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/ledger/tokens/pricing/:profileId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: PricingProfileParamsSchema }, request, reply)
    if (!parsed) return reply
    try {
      await deletePricingProfile(
        prisma,
        parsed.params.profileId,
        actorContext.tenant.organizationId,
        actorContext,
      )
    } catch (error) {
      if (sendPricingError(reply, error)) return reply
      throw error
    }
    return sendNoContent(reply)
  })

  // Value historical usage that was logged before pricing existed (those events
  // stay $0 because cost is computed at write time). Re-prices only still-null
  // events with the current pricing; already-priced rows are untouched.
  app.post('/ledger/tokens/recompute-costs', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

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

  app.get('/ledger/budgets', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const organizationId = actorContext.tenant.organizationId
    const statuses = await listBudgetStatuses(prisma, organizationId)
    const named = await withBudgetScopeNames(prisma, organizationId, statuses)
    return createApiResponse(BudgetStatusResponseSchema.array().parse(named))
  })

  app.put('/ledger/budget', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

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

  app.delete('/ledger/budget', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const query = parseInput(DeleteBudgetQuerySchema, request.query, reply, 'query')
    if (!query) return reply

    const removed = await deleteBudget(
      prisma,
      actorContext.tenant.organizationId,
      query.scopeType,
      query.scopeId,
    )
    if (!removed) {
      sendApiError(reply, 404, 'NOT_FOUND', 'No budget configured for that scope')
      return reply
    }
    return sendNoContent(reply)
  })
}
