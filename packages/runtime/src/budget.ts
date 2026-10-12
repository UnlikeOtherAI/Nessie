import type { PrismaClient } from '@prisma/client'

import type { AdmissionPrismaClient } from './admission-lock.js'
import type { BudgetReservationEstimate } from './budget-reservations.js'

// Scoped period-based usage targets are advisory for every run and API tool.
// Historical enforce/degrade modes still identify a scope for observation, but
// may neither refuse work nor substitute its selected model. Customer credits
// and provider-owned policies remain under UOA's independent authority.

export type BudgetMode = 'off' | 'warn' | 'enforce' | 'degrade' | 'unlimited'
export type BudgetScopeType = 'organization' | 'project' | 'team'
export type BudgetPeriod = 'weekly' | 'monthly' | 'yearly'
export type BudgetLevel = 'ok' | 'warn' | 'over'

export type BudgetScope = {
  organizationId: string
  projectId?: string | null
  teamId?: string | null
}

// The gate's decision for a run. 'degrade' keeps the run going but on a cheaper
// model instead of refusing — so nobody is blocked, spend just slows.
export type BudgetDecision =
  | { action: 'allow' }
  | { action: 'block'; reason: string }
  | { action: 'degrade'; model: string; provider: string; reason: string }

// A read-only observation of the governing budget's period-to-date usage,
// produced ALONGSIDE (never in place of) the gate decision so callers can alert
// on a threshold crossing without changing the verdict. Present only for a
// governing budget that has a cost or token limit and a cap-aware mode
// (warn / enforce / degrade); null for unlimited, off, or no-limit budgets.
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

// The gate's decision PLUS the observation used for alerting. `checkBudget`
// returns only `.decision`, so the verdict path is unchanged; alerting callers
// use `evaluateBudget` and read `.alert`.
export type BudgetEvaluation = {
  decision: BudgetDecision
  alert: BudgetAlertSnapshot | null
}

/**
 * The gate's normalised view of a `budgets` row. Exported for `budget-admin.ts`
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
  blockHumansWhenOver: boolean
  degradeModel: string | null
  degradeProvider: string | null
}

// cost_limit_usd is a Prisma Decimal at runtime; normalize it to a JS number so
// the numeric comparisons (>=, /) below are correct rather than Decimal-vs-number.
type RawBudgetRow = Omit<BudgetRow, 'costLimitUsd'> & {
  costLimitUsd: { toNumber(): number } | null
}

/** Shared with `budget-admin.ts`; see BudgetRow. */
export const toBudgetRow = (raw: RawBudgetRow): BudgetRow => ({
  organizationId: raw.organizationId,
  scopeType: raw.scopeType,
  scopeId: raw.scopeId,
  costLimitUsd: raw.costLimitUsd === null ? null : raw.costLimitUsd.toNumber(),
  tokenLimit: raw.tokenLimit,
  storageLimitBytes: raw.storageLimitBytes,
  mode: raw.mode,
  period: raw.period,
  warnThresholdPercent: raw.warnThresholdPercent,
  blockHumansWhenOver: raw.blockHumansWhenOver,
  degradeModel: raw.degradeModel,
  degradeProvider: raw.degradeProvider,
})

/**
 * Where the current budget period began, in UTC: Monday for a week, the 1st for
 * a month, 1 January for a year. Exported so every view of "this period" — the
 * gate, the alert dedupe and the owner's usage page — reads one clock.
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

// Alerting is observed against any governing budget with a limit and a
// cap-aware mode. `unlimited` is an explicit no-cap; `off` never resolves here.
const isCapAwareMode = (mode: BudgetMode): boolean =>
  mode === 'warn' || mode === 'enforce' || mode === 'degrade'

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

// The decision + alert for an already-resolved budget, so the admission path
// resolves the governing row once and reuses this for the modes it does not
// need to lock.
const evaluateResolved = async (
  prisma: AdmissionPrismaClient,
  budget: BudgetRow | null,
  _opts: { isHuman: boolean },
): Promise<BudgetEvaluation> => {
  if (!budget) {
    return { decision: { action: 'allow' }, alert: null }
  }

  const hasLimit = budget.costLimitUsd !== null || budget.tokenLimit !== null

  if (!isCapAwareMode(budget.mode) || !hasLimit) {
    return { decision: { action: 'allow' }, alert: null }
  }
  const usage = await getPeriodUsage(prisma, budget)
  return { decision: { action: 'allow' }, alert: buildAlertSnapshot(budget, usage) }
}

// Evaluate the governing budget for a run: the gate DECISION plus a read-only
// ALERT snapshot. The decision is byte-identical to the legacy `checkBudget`
// logic; the snapshot is an additional observation and never influences the
// verdict. A single period-usage query feeds both.
//
// This is the OBSERVING read — no lock, no reservation, recorded spend only.
// It is what the mid-run recheck and the in-process API model calls use. A run
// entering the queue is admitted through `admitRunToBudget` instead.
export const evaluateBudget = async (
  prisma: PrismaClient,
  scope: BudgetScope,
  opts: { isHuman: boolean },
): Promise<BudgetEvaluation> =>
  evaluateResolved(prisma, await resolveBudget(prisma, scope), opts)

export const checkBudget = async (
  prisma: PrismaClient,
  scope: BudgetScope,
  opts: { isHuman: boolean },
): Promise<BudgetDecision> => (await evaluateBudget(prisma, scope, opts)).decision

/** Admission observes the same advisory target; estimates never hold or refuse work. */
export const admitRunToBudget = async (
  prisma: PrismaClient,
  scope: BudgetScope,
  opts: { isHuman: boolean; runId: string; estimate: Partial<BudgetReservationEstimate> },
): Promise<BudgetEvaluation> => evaluateBudget(prisma, scope, opts)
