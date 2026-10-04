import type { BillingCyclesListV2 } from '@unlikeotherai/billing-statement-protocol'

type Cycle = BillingCyclesListV2['cycles'][number]

const businessMonthKey = (cycle: Cycle): string =>
  `${cycle.period.month}:${cycle.scope.cycle_scope}:${cycle.scope.team_id ?? ''}`

/** Keep one latest immutable revision per business month and billing scope. */
export const mergeBillingCyclePage = (
  existing: BillingCyclesListV2['cycles'],
  page: BillingCyclesListV2['cycles'],
  firstPage: boolean,
): BillingCyclesListV2['cycles'] => {
  const latest = new Map([...existing, ...page].map((cycle) => [businessMonthKey(cycle), cycle]))
  const order = firstPage ? [...page, ...existing] : [...existing, ...page]
  return [...new Set(order.map(businessMonthKey))].map((key) => latest.get(key)!)
}
