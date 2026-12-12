import { ApiClientError } from '@nessie/client-core'
import {
  CommsCustomerAuthoritiesSchema, FinanceClientCapabilitiesSchema, FinanceClientErrorDetailsSchema,
  FinanceClientPageSchema, FinanceClientResolutionSchema, type FinanceClientRef, type FinanceClientSearchQuery,
} from '@nessie/schemas'
import { useFinanceGetRead } from '../finance-shared/read'
export { useFinancePageAdmission as useFinanceClientAdmission } from '../finance-page-read'

export const financeFailureState = (error: unknown) => {
  if (error instanceof ApiClientError) {
    const parsed = FinanceClientErrorDetailsSchema.safeParse(error.details)
    if (parsed.success) return parsed.data.state
    if (error.status === 401 || error.status === 403) return 'denied'
  }
  return 'unavailable'
}

export const useFinanceClientCapabilities = () => useFinanceGetRead(
  ['capabilities'], '/api/v1/finance/clients/capabilities', FinanceClientCapabilitiesSchema, { renewal: 'retire' },
)

export const useFinanceClientSearch = (query: FinanceClientSearchQuery, fence: string, enabled = true) =>
  useFinanceGetRead(['search', fence, query], '/api/v1/finance/clients', FinanceClientPageSchema, {
    enabled, params: query, renewal: 'retire',
  })

export const useFinanceClientResolution = (reference: FinanceClientRef, fence: string) =>
  useFinanceGetRead(['resolve', fence, reference], '/api/v1/finance/clients/resolve', FinanceClientResolutionSchema, {
    params: reference, renewal: 'retire',
  })

/** Existing selected-team configuration entitlement under the same request-start page lease. */
export const useFinanceClientSettings = (enabled = true) => useFinanceGetRead(
  ['customer-record-settings'], '/api/v1/comms/crm-authorities', CommsCustomerAuthoritiesSchema, { enabled, renewal: 'retire' },
)
