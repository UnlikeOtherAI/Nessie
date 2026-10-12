import type { LocalUsageBy, LocalUsagePeriod } from '@nessie/schemas'

/**
 * The owner's local usage, estimates, prices and budgets — Admin › Usage and
 * limits and Advanced › Telemetry and Model pricing. Never the billing
 * service's credits, which have their own keys and their own page.
 *
 * Every key sits under `usageKeys.all`: a price or a budget changes every
 * estimate on all three pages, so one invalidation of the root refreshes them.
 */
export const usageKeys = {
  all: ['usage'] as const,
  budgets: ['usage', 'budgets'] as const,
  connectorSummary: (groupBy: string) => ['usage', 'connector-summary', groupBy] as const,
  fileSummary: ['usage', 'file-summary'] as const,
  storageQuotas: (scope: string) => ['usage', 'storage-quotas', scope] as const,
  local: (by: LocalUsageBy, period: LocalUsagePeriod) => ['usage', 'local', by, period] as const,
  pricing: ['usage', 'pricing'] as const,
  runTiming: (runId: string) => ['usage', 'run-timing', runId] as const,
  tokenByOutcome: ['usage', 'token-by-outcome'] as const,
  tokenEstimate: ['usage', 'token-estimate'] as const,
  tokenSummary: (groupBy: string) => ['usage', 'token-summary', groupBy] as const,
}
