import { enqueueQueueJob } from '@nessie/db'
import { observeBudget, type BudgetAlertSnapshot } from '@nessie/runtime'
import { BUDGET_ALERT_DISPATCH_TOPIC } from '@nessie/schemas'
import type { BudgetAlertDispatchJobPayload, RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Budget threshold alerting. A scope's budget is a usage target: this observes
 * it before a run and tells the people who manage it when it is crossed. It
 * never refuses, delays or changes a run, and everything below is best-effort
 * and swallows its own errors.
 *
 * One 'threshold' alert per budget scope per period, fired when cumulative usage
 * first reaches the warning level.
 *
 * Durable, crash-safe dedupe is a `budget_alerts` marker row with a unique
 * (scopeType, scopeId, periodStart, kind) constraint: the insert uses
 * skipDuplicates, and only the first inserter emits the TaskEvent + notification.
 *
 * This is Nessie-local operational telemetry only — it never reads or emits any
 * UOA customer credit/statement data.
 */

const formatUsd = (value: number): string => `$${value.toFixed(2)}`

const periodWord: Record<BudgetAlertSnapshot['period'], string> = {
  weekly: 'this week',
  monthly: 'this month',
  yearly: 'this year',
}

const resolveScopeLabel = async (
  prisma: ExecutionDependencies['prisma'],
  alert: BudgetAlertSnapshot,
): Promise<{ label: string; name: string }> => {
  if (alert.scopeType === 'team') {
    const team = await prisma.team.findUnique({
      where: { id: alert.scopeId },
      select: { name: true },
    })
    const name = team?.name ?? ''
    return { label: name ? `Team ${name}` : 'Team budget', name }
  }
  if (alert.scopeType === 'project') {
    const project = await prisma.project.findUnique({
      where: { id: alert.scopeId },
      select: { name: true },
    })
    const name = project?.name ?? ''
    return { label: name ? `Project ${name}` : 'Project budget', name }
  }
  const organization = await prisma.organization.findUnique({
    where: { id: alert.scopeId },
    select: { name: true },
  })
  const name = organization?.name ?? ''
  return { label: name || 'Organisation budget', name }
}

// Local spend is an estimate at the active prices, never a charge, so the
// money figure says so; a token count is exact and needs no qualifier.
const thresholdReason = (alert: BudgetAlertSnapshot, scopeLabel: string): string => {
  const pct = alert.percentUsed === null ? '' : `${alert.percentUsed}% — `
  const spend =
    alert.costLimitUsd !== null
      ? `an estimated ${formatUsd(alert.spentUsd)} of ${formatUsd(alert.costLimitUsd)}`
      : `${alert.spentTokens.toLocaleString()} of ${(alert.tokenLimit ?? 0).toLocaleString()} tokens`
  return `${scopeLabel} has used ${pct}${spend} ${periodWord[alert.period]}.`
}

const emitAlert = async (
  deps: ExecutionDependencies,
  context: RunContext,
  alert: BudgetAlertSnapshot,
  scopeLabel: string,
  scopeName: string,
  reason: string,
): Promise<void> => {
  const kind = 'threshold'
  // Durable once-per-period dedupe: only the first inserter proceeds.
  const inserted = await deps.prisma.budgetAlert.createMany({
    data: [
      {
        organizationId: alert.organizationId,
        scopeType: alert.scopeType,
        scopeId: alert.scopeId,
        period: alert.period,
        periodStart: alert.periodStart,
        kind,
        percentUsed: alert.percentUsed,
        spentUsd: alert.spentUsd,
        costLimitUsd: alert.costLimitUsd,
      },
    ],
    skipDuplicates: true,
  })
  if (inserted.count === 0) {
    return
  }

  // Queryable audit trail on the run's task.
  await deps.prisma.taskEvent.create({
    data: {
      eventType: 'budget.threshold_alert',
      payload: {
        kind,
        scopeType: alert.scopeType,
        scopeId: alert.scopeId,
        period: alert.period,
        level: alert.level,
        percentUsed: alert.percentUsed,
        spentUsd: alert.spentUsd,
        costLimitUsd: alert.costLimitUsd,
        spentTokens: alert.spentTokens,
        tokenLimit: alert.tokenLimit,
        reason,
      },
      taskId: context.task.id,
    },
  })

  // Notify owners + scope managers through the shared push pipeline.
  const dispatchPayload: BudgetAlertDispatchJobPayload = {
    organizationId: alert.organizationId,
    scopeType: alert.scopeType,
    scopeId: alert.scopeId,
    kind,
    period: alert.period,
    // Carried so the consumer's exactly-once delivery claim is window-scoped:
    // without it the same scope + kind would claim the same key every period.
    periodStart: alert.periodStart.toISOString(),
    scopeLabel,
    scopeName,
    percentUsed: alert.percentUsed,
    reason,
    spentUsd: alert.spentUsd,
    costLimitUsd: alert.costLimitUsd,
    spentTokens: alert.spentTokens,
    tokenLimit: alert.tokenLimit,
  }
  await enqueueQueueJob(deps.prisma, {
    idempotencyKey: `budget-alert:${alert.scopeType}:${alert.scopeId}:${alert.periodStart.toISOString()}:${kind}`,
    payload: dispatchPayload,
    topic: BUDGET_ALERT_DISPATCH_TOPIC,
  })
}

/**
 * Alert on a crossed threshold. Safe to call unconditionally: it no-ops without
 * an observed target, below the warning level, and on any internal error.
 */
export const maybeEmitBudgetAlerts = async (
  deps: ExecutionDependencies,
  context: RunContext,
  alert: BudgetAlertSnapshot | null,
): Promise<void> => {
  if (!alert || alert.level === 'ok') {
    return
  }

  try {
    const scope = await resolveScopeLabel(deps.prisma, alert)
    await emitAlert(deps, context, alert, scope.label, scope.name, thresholdReason(alert, scope.label))
  } catch (error) {
    console.error(
      '[worker] budget alert emission failed for run',
      context.run.id,
      error,
    )
  }
}

/**
 * Observe the organisation's usage target for a run it is paying for. A failed
 * read is logged and the run carries on.
 */
export const observeRunBudget = async (
  deps: ExecutionDependencies,
  context: RunContext,
  payload: RunExecuteJobPayload,
): Promise<void> => {
  try {
    const { organizationId, projectId, teamId } = payload.actorContext.tenant
    await maybeEmitBudgetAlerts(deps, context,
      await observeBudget(deps.prisma, { organizationId, projectId, teamId }))
  } catch (error) {
    console.error('[worker] budget observation failed for run', context.run.id, error)
  }
}
