import { FinanceNativeSettlementReviewSchema } from '@nessie/schemas/finance-native-settlement'
import { FinanceNativeMutationResultSchema } from '@nessie/schemas'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { FinanceNativeTransportContextSchema, FinanceNativeTransportDocumentsSchema,
  FinanceSettlementCapabilitiesSchema,
  FINANCE_NATIVE_API_BASE as Base } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeIssuerStateSchema, FinanceNativeRecoveredOperationSchema } from '@nessie/schemas/finance-native-operations'
import { SettlementContextSchema, type FinanceNativeSettlementAdapter, type SettlementSnapshot } from './contracts'
import { SettlementRefusal } from './attempts'

const params = (snapshot: SettlementSnapshot) => new URLSearchParams(Object.entries(snapshot)
  .filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])).toString()
type ReviewedBindings = Pick<FinanceNativeSettlementAdapter,
  'reviewFinanceNativeSettlement' | 'recordFinanceNativeSettlement'>
const unavailable = (): never => { throw new SettlementRefusal('unavailable') }
export const createFinanceNativeSettlementApiAdapter = (api: ApiClient,
  reviewed?: ReviewedBindings, readCapabilities?: () => Promise<unknown>): FinanceNativeSettlementAdapter => ({
  context: async () => {
    const context = FinanceNativeTransportContextSchema.parse(await api.get(Base + '/context'))
    if (!context.ledger) return unavailable()
    const canViewIssuer = context.admittedActions.some(pair => pair.resourceType === 'finance_issuer' && pair.action === 'view')
    const issuer = canViewIssuer ? FinanceNativeIssuerStateSchema.nullable().parse(await api.get(Base + '/issuer?'
      + params({ ledgerId: context.ledger.id })))?.configuration.reference ?? null : null
    let actions: Array<'settlement.record' | 'refund.record' | 'allocation.create' | 'allocation.reverse'> = []
    if (readCapabilities) {
      try {
        const available = FinanceSettlementCapabilitiesSchema.parse(await readCapabilities())
        if (available.organizationId !== context.organizationId || available.teamId !== context.teamId
          || available.ledgerId !== context.ledger.id) return unavailable()
        actions = available.actions
      } catch (error) {
        if (!(error instanceof ApiClientError && error.status === 404)) throw error
      }
    }
    return SettlementContextSchema.parse({ organizationId: context.organizationId, teamId: context.teamId,
      ledgerId: context.ledger.id, issuer, effects: actions.length ? 'admitted' : 'unavailable', actions })
  },
  listSettlements: query => api.post(Base + '/settlements/query', query),
  getSettlement: query => api.get(Base + '/settlements/' + encodeURIComponent(query.settlementId) + '?'
    + params(query.snapshot)),
  getSourceCapacity: query => api.post(Base + '/allocations/query', query),
  getInvoiceBalance: query => api.get(Base + '/invoices/' + encodeURIComponent(query.invoiceId) + '/balance?'
    + params(query.snapshot)),
  listDocuments: async ({ kind, ...query }) => FinanceNativeTransportDocumentsSchema.parse(
    await api.post(Base + (kind === 'invoice' ? '/invoices/query' : '/credits/query'), query)),
  reviewFinanceNativeSettlement: async input =>
    reviewed ? reviewed.reviewFinanceNativeSettlement(input)
      : FinanceNativeSettlementReviewSchema.parse(await api.post(Base + '/settlements/review', input)),
  recordFinanceNativeSettlement: async input =>
    reviewed ? reviewed.recordFinanceNativeSettlement(input)
      : FinanceNativeMutationResultSchema.parse(await api.post(Base + '/settlements', input)),
  allocateFinanceNativeSource: input => api.post(Base + '/allocations', input),
  reverseFinanceNativeAllocation: input => api.post(Base + '/allocations/reverse', input),
  recordFinanceNativeRefund: input => api.post(Base + '/refunds', input),
  recoverFinanceNativeOperation: async ({ key, ...query }) => FinanceNativeRecoveredOperationSchema.parse(
    await api.get(Base + '/operations/' + encodeURIComponent(key) + '?' + new URLSearchParams(query))),
})
