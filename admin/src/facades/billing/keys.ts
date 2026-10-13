// Billing cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

/**
 * Roots only. The scoped keys are built in the billing facade, which owns the
 * UOA capability scope that has to be part of cache identity — one team's
 * manager projection must never be reused after an active-team switch.
 */
export const productAccessKeys = {
  all: ['product-access'] as const,
  scope: (userId?: string, organizationId?: string, teamId?: string, sessionId?: string) =>
    [...productAccessKeys.all, userId, organizationId, teamId, sessionId] as const,
}

export const companyStorageKeys = {
  all: ['uoa-company-storage'] as const,
  scope: (scope: string, locale: string) => [...companyStorageKeys.all, scope, locale] as const,
}

export const companySeatsKeys = {
  all: ['uoa-company-seats'] as const,
  scope: (scope: string, locale: string) => [...companySeatsKeys.all, scope, locale] as const,
}

export const billingKeys = {
  capability: ['uoa-billing-capability'] as const,
  credits: ['uoa-billing-credits'] as const,
  recurringAddons: ['uoa-billing-recurring-addons'] as const,
  statement: ['uoa-billing-statement'] as const,
  purchaseStatus: ['uoa-billing-purchase-status'] as const,
  region: ['uoa-billing-region'] as const,
  creditBudgets: (scope: string) => ['uoa-credit-budgets', scope] as const,
  heldRunCreditBudgets: (scope: string) => ['held-run-credit-budgets', scope] as const,
  cycles: (scope: string, cursor: string | null) =>
    ['uoa-billing-cycles', scope, cursor] as const,
  cycle: (scope: string, id: string | null) =>
    ['uoa-billing-cycle', scope, id] as const,
  invoices: (scope: string, month: string, cursor: string | null) =>
    ['uoa-billing-invoices', scope, month, cursor] as const,
  invoice: (scope: string, month: string, id: string | null) =>
    ['uoa-billing-invoice', scope, month, id] as const,
}
