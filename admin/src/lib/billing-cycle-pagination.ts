import type { BillingOrganisationFinancialTypes } from '@unlikeotherai/billing-statement-protocol'


type Cycle = BillingOrganisationFinancialTypes['cycles_list_response']['cycles'][number]

const businessMonthKey = (cycle: Cycle): string =>
  `${cycle.product.id}:${cycle.period.month}:${cycle.scope.cycle_scope}:${cycle.scope.team_id ?? ''}`

/** Keep one latest immutable revision per business month and billing scope. */
export const mergeBillingCyclePage = (
  existing: Cycle[],
  page: Cycle[],
  firstPage: boolean,
): Cycle[] => {
  const latest = new Map([...existing, ...page].map((cycle) => [businessMonthKey(cycle), cycle]))
  const order = firstPage ? [...page, ...existing] : [...existing, ...page]
  return [...new Set(order.map(businessMonthKey))].map((key) => latest.get(key)!)
}
