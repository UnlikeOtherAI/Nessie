import type { UoaOrganisationBillingClient } from './uoa-billing-client.js'
import { createUoaBillingSubjectBody } from './uoa-billing-client.js'

export type BillingHistoryMode = 'live' | 'sandbox'
export const organisationHistorySubject = (client: UoaOrganisationBillingClient, mode?: BillingHistoryMode) => ({
  ...createUoaBillingSubjectBody(client.subject), financial_scope: 'organisation' as const,
  ...(mode ? { billing_mode: mode } : {}),
})

/** Response subjects may omit optional history selectors; action bodies must retain them. */
export const matchesHistorySubject = (
  value: Record<string, unknown>, subject: ReturnType<typeof organisationHistorySubject>, action = false,
): boolean => Object.entries(subject).every(([key, expected]) =>
  (!action && (key === 'financial_scope' || key === 'billing_mode') && value[key] === undefined)
  || value[key] === expected)
