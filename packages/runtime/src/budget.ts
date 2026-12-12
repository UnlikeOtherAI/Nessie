import type { PrismaClient } from '@prisma/client'

import type { AdmissionPrismaClient } from './admission-lock.js'

// Scoped period-based usage targets are advisory for every run and API tool.
// There is no gate here and nothing returns a verdict: the only outputs are
// recorded usage and an alert snapshot. Customer credits and provider-owned
// policies remain under UOA's independent authority.

/** `off` inherits the scope above, `warn` is a target with alerts, `unlimited` has none. */
export type BudgetMode = 'off' | 'warn' | 'unlimited'
export type BudgetScopeType = 'organization' | 'project' | 'team'
export type BudgetPeriod = 'weekly' | 'monthly' | 'yearly'
export type BudgetLevel = 'ok' | 'warn' | 'over'

export type BudgetScope = {
  organizationId: string
  projectId?: string | null
  teamId?: string | null
}

// A read-only observation of the governing budget's period-to-date usage, so
// callers can alert on a threshold crossing. Present only for a governing
// `warn` budget with a cost or token target; null for unlimited, off, or none.
export type BudgetAlertSnapshot = {
  organizationId: string
  scopeType: BudgetScopeType
  scopeId: string
  mode: BudgetMode
  period: BudgetPeriod
  // Start of the current budget period (UTC) — the dedupe key for "alert once
  // per budget per period".
  periodStart: Date
  spentUsd: number
  costLimitUsd: number | null
  spentTokens: number
  tokenLimit: number | null
  percentUsed: number | null
  warnThresholdPercent: number
  level: BudgetLevel
}

/**
 * The normalised view of a `budgets` row. Exported for `budget-admin.ts`
 * only — it is the shape the two faces of this subsystem share, not a contract
 * for anything outside it.
 */
export type BudgetRow = {
  organizationId: string
  scopeType: BudgetScopeType
  scopeId: string
  costLimitUsd: number | null
  tokenLimit: number | null
  storageLimitBytes: bigint | null
  mode: BudgetMode
  period: BudgetPeriod
  warnThresholdPercent: number
}

// cost_limit_usd is a Prisma Decimal at runtime; normalize it to a JS number so
// the numeric comparisons (>=, /) below are correct rather than Decimal-vs-number.
// The column enum still holds `enforce` and `degrade` rows, which read as `warn`.
type RawBudgetRow = Omit<BudgetRow, 'costLimitUsd' | 'mode'> & {
  costLimitUsd: { toNumber(): number } | null
  mode: BudgetMode | 'enforce' | 'degrade'
}

/** Shared with `budget-admin.ts`; see BudgetRow. */
export const toBudgetRow = (raw: RawBudgetRow): BudgetRow => ({
  organizationId: raw.organizationId,
  scopeType: raw.scopeType,
  scopeId: raw.scopeId,
  costLimitUsd: raw.costLimitUsd === null ? null : raw.costLimitUsd.toNumber(),
  tokenLimit: raw.tokenLimit,
  storageLimitBytes: raw.storageLimitBytes,
  mode: raw.mode === 'enforce' || raw.mode === 'degrade' ? 'warn' : raw.mode,
  period: raw.period,
  warnThresholdPercent: raw.warnThresholdPercent,
})

/**
 * Where the current budget period began, in UTC: Monday for a week, the 1st for
 * a month, 1 January for a year. Exported so every view of "this period" — the
 * observation, the alert dedupe and the owner's usage page — reads one clock.
 */
export const budgetPeriodStart = (period: BudgetPeriod, now: Date): Date => {
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth()
  const date = now.getUTCDate()
  if (period === 'yearly') return new Date(Date.UTC(year, 0, 1))
  if (period === 'monthly') return new Date(Date.UTC(year, month, 1))
  // weekly: start of the current ISO week (Monday) in UTC.
  const dow = new Date(Date.UTC(year, month, date)).getUTCDay() // 0=Sun..6=Sat
  const daysSinceMonday = (dow + 6) % 7
  return new Date(Date.UTC(year, month, date - daysSinceMonday))
}

const periodLabel: Record<BudgetPeriod, string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  yearly: 'Yearly',
}

const scopeUsageWhere = (row: Pick<BudgetRow, 'scopeType' | 'scopeId'>) => {
  if (row.scopeType === 'team') return { teamId: row.scopeId }
  if (row.scopeType === 'project') return { projectId: row.scopeId }
  return { organizationId: row.scopeId }
}

type PeriodUsage = { spentUsd: number; spentTokens: number }

/** Recorded period-to-date spend: `token_ledger_events` and nothing else. */
export const getPeriodUsage = async (
  prisma: AdmissionPrismaClient,
  row: Pick<BudgetRow, 'scopeType' | 'scopeId' | 'period'>,
): Promise<PeriodUsage> => {
  const result = await prisma.tokenLedgerEvent.aggregate({
    _sum: { estimatedCostAmount: true, totalTokens: true },
    where: {
      ...scopeUsageWhere(row),
      occurredAt: { gte: budgetPeriodStart(row.period, new Date()) },
    },
  })
  return {
    spentUsd: result._sum.estimatedCostAmount?.toNumber() ?? 0,
    spentTokens: result._sum.totalTokens ?? 0,
  }
}

const formatUsd = (value: number): string => `$${value.toFixed(2)}`

export const overCapReason = (row: BudgetRow, spentUsd: number, spentTokens: number): string | null => {
  const label = periodLabel[row.period]
  if (row.costLimitUsd !== null && spentUsd >= row.costLimitUsd) {
    return `${label} cost budget exceeded (${formatUsd(spentUsd)} of ${formatUsd(row.costLimitUsd)})`
  }
  if (row.tokenLimit !== null && spentTokens >= row.tokenLimit) {
    return `${label} token budget exceeded (${spentTokens.toLocaleString()} of ${row.tokenLimit.toLocaleString()} tokens)`
  }
  return null
}

const percentOf = (spent: number, limit: number | null): number | null =>
  limit !== null && limit > 0 ? (spent / limit) * 100 : null

export const maxPercent = (row: BudgetRow, spentUsd: number, spentTokens: number): number | null => {
  const parts = [percentOf(spentUsd, row.costLimitUsd), percentOf(spentTokens, row.tokenLimit)].filter(
    (value): value is number => value !== null,
  )
  return parts.length === 0 ? null : Math.round(Math.max(...parts))
}

/**
 * The scopes a run's budget is looked for in, most specific first: its project,
 * then its team, then its organisation. Exported so the order is pinned by a
 * test rather than restated in one.
 */
export const budgetScopeCandidates = (
  scope: BudgetScope,
): Array<{ scopeType: BudgetScopeType; scopeId: string }> => {
  const candidates: Array<{ scopeType: BudgetScopeType; scopeId: string }> = []
  if (scope.projectId) candidates.push({ scopeType: 'project', scopeId: scope.projectId })
  if (scope.teamId) candidates.push({ scopeType: 'team', scopeId: scope.teamId })
  candidates.push({ scopeType: 'organization', scopeId: scope.organizationId })
  return candidates
}

// The governing budget for a run: most-specific scope whose mode is not 'off'.
const resolveBudget = async (
  prisma: PrismaClient,
  scope: BudgetScope,
): Promise<BudgetRow | null> => {
  const candidates = budgetScopeCandidates(scope)

  const rows = (
    await prisma.budget.findMany({
      where: { OR: candidates.map((c) => ({ scopeType: c.scopeType, scopeId: c.scopeId })) },
    })
  ).map(toBudgetRow)

  for (const candidate of candidates) {
    const row = rows.find(
      (r) => r.scopeType === candidate.scopeType && r.scopeId === candidate.scopeId,
    )
    if (row && row.mode !== 'off') return row
  }
  return null
}

const buildAlertSnapshot = (
  row: BudgetRow,
  usage: { spentUsd: number; spentTokens: number },
): BudgetAlertSnapshot => {
  const over = overCapReason(row, usage.spentUsd, usage.spentTokens) !== null
  const percentUsed = maxPercent(row, usage.spentUsd, usage.spentTokens)
  const warnReached = percentUsed !== null && percentUsed >= row.warnThresholdPercent
  const level: BudgetLevel = over ? 'over' : warnReached ? 'warn' : 'ok'
  return {
    organizationId: row.organizationId,
    scopeType: row.scopeType,
    scopeId: row.scopeId,
    mode: row.mode,
    period: row.period,
    periodStart: budgetPeriodStart(row.period, new Date()),
    spentUsd: usage.spentUsd,
    costLimitUsd: row.costLimitUsd,
    spentTokens: usage.spentTokens,
    tokenLimit: row.tokenLimit,
    percentUsed,
    warnThresholdPercent: row.warnThresholdPercent,
    level,
  }
}

/**
 * Observe the governing budget's recorded usage against its target. Never a
 * verdict: callers alert on the snapshot and carry on with the work.
 */
export const observeBudget = async (
  prisma: PrismaClient,
  scope: BudgetScope,
): Promise<BudgetAlertSnapshot | null> => {
  const budget = await resolveBudget(prisma, scope)
  // `unlimited` is an explicit no-target; `off` never resolves here.
  if (budget?.mode !== 'warn') return null
  if (budget.costLimitUsd === null && budget.tokenLimit === null) return null
  return buildAlertSnapshot(budget, await getPeriodUsage(prisma, budget))
}
