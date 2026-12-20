import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'

export {
  createPricingProfile,
  deletePricingProfile,
  listPricingProfiles,
} from './pricing-profiles.js'

/**
 * The cost a connector event contributes to a local aggregate.
 *
 * One expression, named once and used by both connector queries below — they
 * previously carried a copy each of a four-way OR over `productSlug`,
 * `product_slug`, `product` and `source`, which is what an unschema'd metadata
 * column costs: whether a call was billed depended on which spelling its writer
 * happened to pick, and a new spelling silently started charging.
 *
 * `metering` is now written by the one door every event goes through
 * (`recordConnectorUsage`, `@nessie/runtime`), and it is exactly equivalent to
 * the old chain for rows written before it: migration
 * `20260720234500_retire_deepwater_local_cost_mirror` nulled `cost_amount` on
 * every row the chain matched, and its `connector_usage_events_deepwater_cost_boundary`
 * trigger rejects any attempt to give one a cost since. `SUM` skips those NULLs
 * exactly as this `CASE` skips them with a zero.
 */
const BILLABLE_CONNECTOR_COST =
  `CASE WHEN metadata->>'metering' = 'operational_only' THEN 0 ELSE cost_amount END`

/**
 * Effective token total for a `token_ledger_events` row. Historical rows from
 * local/provider adapters that reported input and output tokens without
 * `total_tokens` (or with `0`) fall back to `input_tokens + output_tokens`.
 */
export const effectiveTotalTokensSql = (prefix = ''): string =>
  `COALESCE(NULLIF(${prefix}total_tokens, 0), COALESCE(${prefix}input_tokens, 0) + COALESCE(${prefix}output_tokens, 0))`

/**
 * Every ledger read below is one team's: a usage row of another team is never
 * counted, for an owner either (docs/standards/team-model.md). Pricing and
 * budgets are organisation inputs and are not read here.
 */
export const getTokenUsageSummary = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: {
    projectId?: string
    /**
     * The selected team (mandatory). `null` only for the organisation's own
     * budget projection (`getMonthlyTokenEstimate`), an organisation input.
     */
    teamId: string | null
    channelId?: string
    runId?: string
    agentId?: string
    userId?: string
    actorId?: string
    provider?: string
    model?: string
    from?: string
    to?: string
    groupBy?: string
  },
) => {
  const conditions: string[] = ['"organization_id" = $1::uuid']
  const params: unknown[] = [organizationId]
  let paramIdx = 2
  // …and the team, always: an absent team matches none.
  if (filters.teamId !== null) {
    conditions.push(`"team_id" = $${paramIdx++}::uuid`)
    params.push(filters.teamId || NO_SELECTED_TEAM_ID)
  }

  if (filters?.projectId) {
    conditions.push(`"project_id" = $${paramIdx++}::uuid`)
    params.push(filters.projectId)
  }
  if (filters?.channelId) {
    conditions.push(`"channel_id" = $${paramIdx++}::uuid`)
    params.push(filters.channelId)
  }
  if (filters?.runId) {
    conditions.push(`"run_id" = $${paramIdx++}::uuid`)
    params.push(filters.runId)
  }
  if (filters?.agentId) {
    conditions.push(`"agent_id" = $${paramIdx++}::uuid`)
    params.push(filters.agentId)
  }
  if (filters?.userId) {
    conditions.push(`"user_id" = $${paramIdx++}::uuid`)
    params.push(filters.userId)
  }
  if (filters?.actorId) {
    conditions.push(`"actor_id" = $${paramIdx++}`)
    params.push(filters.actorId)
  }
  if (filters?.provider) {
    conditions.push(`"provider" = $${paramIdx++}`)
    params.push(filters.provider)
  }
  if (filters?.model) {
    conditions.push(`"model" = $${paramIdx++}`)
    params.push(filters.model)
  }
  if (filters?.from) {
    conditions.push(`"occurred_at" >= $${paramIdx++}`)
    params.push(new Date(filters.from))
  }
  if (filters?.to) {
    conditions.push(`"occurred_at" <= $${paramIdx++}`)
    params.push(new Date(filters.to))
  }

  const whereClause = conditions.join(' AND ')
  const groupByColumn = filters?.groupBy
    ? {
        provider: '"provider"',
        model: '"model"',
        runId: '"run_id"',
        channelId: '"channel_id"',
        agentId: '"agent_id"',
        userId: '"user_id"',
        actorId: '"actor_id"',
        operationType: '"operation_type"',
      }[filters.groupBy] ?? '"provider"'
    : null

  // Tokens the model service bills that no price covers. The estimate leaves
  // them out, so a total of $0 is "no price", not "free" — the same count
  // Usage and limits shows (`local-usage.ts`). Personal-plan and own-computer
  // usage has no estimate by design and is not counted.
  const effectiveTotalTokens = effectiveTotalTokensSql()
  const unpricedTokensSql = `COALESCE(SUM(CASE
         WHEN estimated_cost_amount IS NULL AND billing_source = 'ledger' THEN ${effectiveTotalTokens}
         ELSE 0
       END), 0)`

  // Totals
  const totals = await prisma.$queryRawUnsafe<
    Array<{
      total_input: bigint
      total_cache_read: bigint
      total_output: bigint
      total_tokens: bigint
      total_estimated: number
      total_provider: number
      total_unpriced: bigint
    }>
  >(
    `SELECT
       COALESCE(SUM(input_tokens), 0) as total_input,
       COALESCE(SUM(cache_read_tokens), 0) as total_cache_read,
       COALESCE(SUM(output_tokens), 0) as total_output,
       COALESCE(SUM(${effectiveTotalTokens}), 0) as total_tokens,
       COALESCE(SUM(estimated_cost_amount), 0) as total_estimated,
       COALESCE(SUM(provider_cost_amount), 0) as total_provider,
       ${unpricedTokensSql} as total_unpriced
     FROM token_ledger_events
     WHERE ${whereClause}`,
    ...params,
  )

  const row = totals[0]

  // Breakdowns
  const breakdowns: Array<{
    key: string
    inputTokens: number
    cacheReadTokens: number
    outputTokens: number
    totalTokens: number
    estimatedCost: number
    providerReportedCost: number
    unpricedTokens: number
  }> = []

  if (groupByColumn) {
    const grouped = await prisma.$queryRawUnsafe<
      Array<{
        key: string
        input_tokens: bigint
        cache_read_tokens: bigint
        output_tokens: bigint
        total_tokens: bigint
        estimated_cost: number
        provider_cost: number
        unpriced_tokens: bigint
      }>
    >(
      `SELECT
         ${groupByColumn} as key,
         COALESCE(SUM(input_tokens), 0) as input_tokens,
         COALESCE(SUM(cache_read_tokens), 0) as cache_read_tokens,
         COALESCE(SUM(output_tokens), 0) as output_tokens,
         COALESCE(SUM(${effectiveTotalTokens}), 0) as total_tokens,
         COALESCE(SUM(estimated_cost_amount), 0) as estimated_cost,
         COALESCE(SUM(provider_cost_amount), 0) as provider_cost,
         ${unpricedTokensSql} as unpriced_tokens
       FROM token_ledger_events
       WHERE ${whereClause}
       GROUP BY ${groupByColumn}
       ORDER BY total_tokens DESC`,
      ...params,
    )

    for (const g of grouped) {
      breakdowns.push({
        key: g.key ?? 'unknown',
        inputTokens: Number(g.input_tokens),
        cacheReadTokens: Number(g.cache_read_tokens),
        outputTokens: Number(g.output_tokens),
        totalTokens: Number(g.total_tokens),
        estimatedCost: Number(g.estimated_cost),
        providerReportedCost: Number(g.provider_cost),
        unpricedTokens: Number(g.unpriced_tokens),
      })
    }
  }

  return {
    totalInputTokens: Number(row?.total_input ?? 0),
    totalCacheReadTokens: Number(row?.total_cache_read ?? 0),
    totalOutputTokens: Number(row?.total_output ?? 0),
    totalTokens: Number(row?.total_tokens ?? 0),
    totalEstimatedCost: Number(row?.total_estimated ?? 0),
    totalUnpricedTokens: Number(row?.total_unpriced ?? 0),
    totalProviderReportedCost: Number(row?.total_provider ?? 0),
    currency: 'USD',
    breakdowns,
  }
}

// Organisation-management local telemetry: token spend split by the terminal outcome of the
// run that produced it (completed / failed / cancelled / running / unknown), so
// spend burned by FAILED runs is visible and attributable rather than lost in
// the aggregate (buzz #1659). Joins token_ledger_events to runs on run_id; a
// null/absent run maps to 'unknown'. This is Nessie-local ops data — never UOA
// customer credits.
export const getRunOutcomeUsageSummary = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: { from?: string; to?: string; teamId: string },
) => {
  const conditions: string[] = ['e."organization_id" = $1::uuid', 'e."team_id" = $2::uuid']
  const params: unknown[] = [organizationId, filters.teamId || NO_SELECTED_TEAM_ID]
  let paramIdx = 3

  if (filters?.from) {
    conditions.push(`e."occurred_at" >= $${paramIdx++}`)
    params.push(new Date(filters.from))
  }
  if (filters?.to) {
    conditions.push(`e."occurred_at" <= $${paramIdx++}`)
    params.push(new Date(filters.to))
  }

  const whereClause = conditions.join(' AND ')
  const rows = await prisma.$queryRawUnsafe<
    Array<{
      outcome: string | null
      total_tokens: bigint
      estimated_cost: number
      event_count: bigint
      run_count: bigint
    }>
  >(
    `SELECT
       COALESCE(r."status"::text, 'unknown') as outcome,
       COALESCE(SUM(${effectiveTotalTokensSql('e.')}), 0) as total_tokens,
       COALESCE(SUM(e.estimated_cost_amount), 0) as estimated_cost,
       COUNT(e.id) as event_count,
       COUNT(DISTINCT e.run_id) as run_count
     FROM token_ledger_events e
     LEFT JOIN runs r ON e.run_id = r.id
     WHERE ${whereClause}
     GROUP BY COALESCE(r."status"::text, 'unknown')
     ORDER BY estimated_cost DESC`,
    ...params,
  )

  const outcomes = rows.map((row) => ({
    outcome: row.outcome ?? 'unknown',
    totalTokens: Number(row.total_tokens),
    estimatedCost: Number(row.estimated_cost),
    eventCount: Number(row.event_count),
    runCount: Number(row.run_count),
  }))

  const failed = outcomes.find((o) => o.outcome === 'failed')
  return {
    currency: 'USD',
    outcomes,
    failedEstimatedCost: failed?.estimatedCost ?? 0,
    failedTotalTokens: failed?.totalTokens ?? 0,
  }
}

export const getConnectorUsageSummary = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: {
    connectorType?: string
    agentId?: string
    userId?: string
    channelId?: string
    connectorId?: string
    from?: string
    to?: string
    groupBy?: string | null
    /** The selected team (mandatory). */
    teamId: string
  },
) => {
  const conditions: string[] = ['"organization_id" = $1::uuid', '"team_id" = $2::uuid']
  const params: unknown[] = [organizationId, filters.teamId || NO_SELECTED_TEAM_ID]
  let paramIdx = 3

  if (filters?.connectorType) {
    conditions.push(`"connector_type" = $${paramIdx++}`)
    params.push(filters.connectorType)
  }
  if (filters?.agentId) {
    conditions.push(`"agent_id" = $${paramIdx++}::uuid`)
    params.push(filters.agentId)
  }
  if (filters?.userId) {
    conditions.push(`"user_id" = $${paramIdx++}::uuid`)
    params.push(filters.userId)
  }
  if (filters?.channelId) {
    conditions.push(`"channel_id" = $${paramIdx++}::uuid`)
    params.push(filters.channelId)
  }
  if (filters?.connectorId) {
    conditions.push(`"connector_id" = $${paramIdx++}::uuid`)
    params.push(filters.connectorId)
  }
  if (filters?.from) {
    conditions.push(`"occurred_at" >= $${paramIdx++}`)
    params.push(new Date(filters.from))
  }
  if (filters?.to) {
    conditions.push(`"occurred_at" <= $${paramIdx++}`)
    params.push(new Date(filters.to))
  }

  const whereClause = conditions.join(' AND ')
  const groupByColumn = filters?.groupBy
    ? {
        connectorType: '"connector_type"',
        agentId: '"agent_id"',
        userId: '"user_id"',
        channelId: '"channel_id"',
        connectorId: '"connector_id"',
        operation: '"operation"',
      }[filters.groupBy] ?? '"connector_type"'
    : null

  const totals = await prisma.$queryRawUnsafe<
    Array<{
      total_calls: bigint
      total_units: bigint
      total_cost: number
    }>
  >(
    `SELECT
       COALESCE(SUM(calls), 0) as total_calls,
       COALESCE(SUM(units), 0) as total_units,
       COALESCE(SUM(${BILLABLE_CONNECTOR_COST}), 0) as total_cost
     FROM connector_usage_events
     WHERE ${whereClause}`,
    ...params,
  )

  const row = totals[0]
  const breakdowns: Array<{
    key: string
    calls: number
    units: number
    cost: number
  }> = []

  if (groupByColumn) {
    const grouped = await prisma.$queryRawUnsafe<
      Array<{
        key: string
        calls: bigint
        units: bigint
        cost: number
      }>
    >(
      `SELECT
         ${groupByColumn} as key,
         COALESCE(SUM(calls), 0) as calls,
         COALESCE(SUM(units), 0) as units,
         COALESCE(SUM(${BILLABLE_CONNECTOR_COST}), 0) as cost
       FROM connector_usage_events
       WHERE ${whereClause}
       GROUP BY ${groupByColumn}
       ORDER BY calls DESC`,
      ...params,
    )

    for (const g of grouped) {
      breakdowns.push({
        key: g.key ?? 'unknown',
        calls: Number(g.calls),
        units: Number(g.units),
        cost: Number(g.cost),
      })
    }
  }

  return {
    totalCalls: Number(row?.total_calls ?? 0),
    totalUnits: Number(row?.total_units ?? 0),
    totalCost: Number(row?.total_cost ?? 0),
    currency: 'USD',
    breakdowns,
  }
}

export const getFileUsageSummary = async (
  prisma: PrismaClient,
  organizationId: string,
  filters?: {
    from?: string
    to?: string
  },
) => {
  const transferWhere: Prisma.ConnectorUsageEventWhereInput = {
    organizationId,
    connectorType: 'storage',
    unitType: 'bytes',
  }
  const occurredAt: Prisma.DateTimeFilter = {}
  if (filters?.from) {
    occurredAt.gte = new Date(filters.from)
  }
  if (filters?.to) {
    occurredAt.lte = new Date(filters.to)
  }
  if (Object.keys(occurredAt).length > 0) {
    transferWhere.occurredAt = occurredAt
  }

  const [stored, transferTotals, transferBreakdowns] = await Promise.all([
    prisma.attachment.aggregate({
      where: { organizationId },
      _count: { id: true },
      _sum: { sizeBytes: true },
    }),
    prisma.connectorUsageEvent.aggregate({
      where: transferWhere,
      _count: { id: true },
      _sum: { units: true },
    }),
    prisma.connectorUsageEvent.groupBy({
      by: ['operation'],
      where: transferWhere,
      _count: { id: true },
      _sum: { units: true },
    }),
  ])

  const breakdowns = transferBreakdowns
    .map((row) => ({
      key: row.operation ?? 'unknown',
      bytes: Number(row._sum.units ?? 0),
      events: row._count.id,
    }))
    .sort((left, right) => right.bytes - left.bytes)

  return {
    currentStoredBytes: Number(stored._sum.sizeBytes ?? 0),
    currentAttachmentCount: stored._count.id,
    totalTransferBytes: Number(transferTotals._sum.units ?? 0),
    totalTransferEvents: transferTotals._count.id,
    uploadBytes: breakdowns
      .filter((row) => row.key === 'upload')
      .reduce((sum, row) => sum + row.bytes, 0),
    downloadBytes: breakdowns
      .filter((row) => row.key === 'download')
      .reduce((sum, row) => sum + row.bytes, 0),
    breakdowns,
  }
}

export const getMonthlyEstimate = async (
  prisma: PrismaClient,
  organizationId: string,
) => {
  const now = new Date()
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const daysElapsed = Math.max(1, Math.ceil((now.getTime() - monthStart.getTime()) / 86400000))
  const daysInMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
  ).getUTCDate()

  // The organisation's budget projection: every team's spend, totals only.
  const summary = await getTokenUsageSummary(prisma, organizationId, {
    from: monthStart.toISOString(),
    teamId: null,
    to: now.toISOString(),
  })

  const dailyRate = summary.totalEstimatedCost / daysElapsed
  const projectedMonthlyCost = dailyRate * daysInMonth

  return {
    currentMonthUsage: summary.totalTokens,
    currentMonthCost: summary.totalEstimatedCost,
    projectedMonthlyCost,
    currency: 'USD',
    daysElapsed,
    daysInMonth,
  }
}
