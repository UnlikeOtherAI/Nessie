import type { LocalUsageBy, LocalUsagePeriod } from '@nessie/schemas'

export const USAGE_BY: readonly LocalUsageBy[] = ['team', 'agent', 'person']
export const USAGE_PERIODS: readonly LocalUsagePeriod[] = ['week', 'month', 'year']

// Where a named row opens: its own page, so "which agent is this" is one tap.
export const ROW_HREF: Record<LocalUsageBy, ((id: string) => string) | null> = {
  agent: (id) => `/admin/agents/${id}`,
  person: null,
  team: (id) => `/admin/teams/${id}`,
}
