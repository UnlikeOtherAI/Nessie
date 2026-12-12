import { ApiClientError } from '@nessie/client-core'
import { FinanceClientCapabilitiesSchema, FinanceClientErrorDetailsSchema, FinanceClientPageSchema,
  FinanceClientResolutionSchema, CommsCustomerAuthoritiesSchema, type FinanceClientRef, type FinanceClientSearchQuery } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageRead as useFinanceRead } from '../finance-page-read'
export { useFinancePageAdmission as useFinanceClientAdmission } from '../finance-page-read'

export const financeFailureState = (error: unknown) => {
  if (error instanceof ApiClientError) {
    const parsed = FinanceClientErrorDetailsSchema.safeParse(error.details)
    if (parsed.success) return parsed.data.state
    if (error.status === 401 || error.status === 403) return 'denied'
  }
  return 'unavailable'
}

export const useFinanceClientCapabilities = () => {
  const api = useApiClient()
  return useFinanceRead(['capabilities'], async () =>
    FinanceClientCapabilitiesSchema.parse(await api.get('/api/v1/finance/clients/capabilities')), true, 'retire')
}
export const useFinanceClientSearch = (query: FinanceClientSearchQuery, fence: string, enabled = true) => {
  const api = useApiClient()
  return useFinanceRead(['search', fence, query], async () => {
    const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined)
      .map(([name, value]) => [name, String(value)]))
    return FinanceClientPageSchema.parse(await api.get('/api/v1/finance/clients?' + params))
  }, enabled, 'retire')
}
export const useFinanceClientResolution = (reference: FinanceClientRef, fence: string) => {
  const api = useApiClient()
  return useFinanceRead(['resolve', fence, reference], async () => FinanceClientResolutionSchema.parse(
    await api.get('/api/v1/finance/clients/resolve?' + new URLSearchParams(reference))), true, 'retire')
}

/** Existing selected-team configuration entitlement under the same request-start page lease. */
export const useFinanceClientSettings = (enabled = true) => {
  const api = useApiClient()
  return useFinanceRead(['customer-record-settings'], async () =>
    CommsCustomerAuthoritiesSchema.parse(await api.get('/api/v1/comms/crm-authorities')), enabled, 'retire')
}
