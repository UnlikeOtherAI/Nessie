import { ApiClientError } from '@nessie/client-core'
import { FinanceNativeTransportContextSchema, FINANCE_NATIVE_API_BASE,
  type FinanceNativeTransportContext, type FinanceNativeTransportRequirement } from '@nessie/schemas/finance-native-transport'
import type { FinanceClientRef } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useActiveFinanceEntity } from '../finance-entities/active-entity'
import { useFinancePageRead } from '../finance-page-read'
import { useScopedFinanceRead } from '../finance-shared/read'
import { loadFinanceNativeSummary, NativeSummaryLimitError, type NativeSummaryTransport } from './load'
import { canReadNativeSummary, nativeSummaryFilter } from './model'

export { FinanceNativeTransportContextSchema as NativeHomeContextSchema } from '@nessie/schemas/finance-native-transport'
export type NativeHomeContext = FinanceNativeTransportContext
export const hasNativeAction = (context: NativeHomeContext, requirement: FinanceNativeTransportRequirement) =>
  context.admittedActions.some(item => item.resourceType === requirement.resourceType
    && item.action === requirement.action)
export const nativeSummaryFailure = (error: unknown) => error instanceof NativeSummaryLimitError ? 'tooMany'
  : error instanceof ApiClientError && (error.status === 401 || error.status === 403) ? 'denied' : 'unavailable'
export const useFinanceNativeHomeContext = (enabled = true) => {
  const { activeEntityId, isLoading: entityLoading, entitySelectionInvalid } = useActiveFinanceEntity()
  return useScopedFinanceRead(
    ['native-home-context', activeEntityId, entitySelectionInvalid],
    FINANCE_NATIVE_API_BASE + '/context',
    FinanceNativeTransportContextSchema,
    {
      enabled: enabled && !entityLoading && !entitySelectionInvalid,
      params: activeEntityId ? { entityId: activeEntityId } : undefined,
      scopeError: 'Native Finance context scope mismatch',
    },
  )
}
export const nativeSnapshotQuery = (snapshot: { ledgerId: string; throughSequence?: string;
  knownThrough?: string; effectiveThrough?: string }) => new URLSearchParams(Object.entries(snapshot)
  .filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])).toString()
export const useFinanceNativeSummary = (
  context: ReturnType<typeof useFinanceNativeHomeContext>, client?: FinanceClientRef,
  schedule?: NativeSummaryTransport['getSchedule'],
) => {
  const api = useApiClient()
  const data = context.data
  const allowed = Boolean(data?.ledger && canReadNativeSummary(data) && context.canUse())
  const filter = nativeSummaryFilter(client)
  return useFinancePageRead(['native-summary', data, filter, Boolean(schedule)], async () => {
    if (!data?.ledger || !context.canUse()) throw new Error('Native Finance context unavailable')
    return loadFinanceNativeSummary({
      listInvoices: ({ kind: _kind, ...input }) => api.post(FINANCE_NATIVE_API_BASE + '/invoices/query', input),
      getInvoiceBalance: input => api.get(FINANCE_NATIVE_API_BASE + '/invoices/' + encodeURIComponent(input.invoiceId)
        + '/balance?' + nativeSnapshotQuery(input.snapshot)),
      clientPosition: {
        listDocuments: ({ kind, ...input }) => api.post(FINANCE_NATIVE_API_BASE
          + (kind === 'invoice' ? '/invoices/query' : '/credits/query'), input),
        listSettlements: input => api.post(FINANCE_NATIVE_API_BASE + '/settlements/query', input),
        getCapacity: input => api.post(FINANCE_NATIVE_API_BASE + '/allocations/query', input),
      },
      getSchedule: input => {
        if (!schedule || !hasNativeAction(data, { resourceType: 'finance_forecast', action: 'view' })
          || !hasNativeAction(data, { resourceType: 'finance_issuer', action: 'view' }))
          return Promise.reject(new ApiClientError('Native schedule port unavailable', 'FINANCE_NATIVE_UNAVAILABLE', 503))
        return schedule(input)
      },
    }, { organizationId: data.organizationId, teamId: data.teamId, ledgerId: data.ledger.id }, filter, context.canUse)
  }, allowed)
}
