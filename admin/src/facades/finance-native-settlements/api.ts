import { FinanceNativeSettlementReviewSchema } from '@nessie/schemas/finance-native-settlement'
import { FinanceNativeMutationResultSchema } from '@nessie/schemas'
import type { ApiClient } from '@nessie/client-core'
import { FinanceNativeTransportContextSchema, FinanceNativeTransportDocumentsSchema,
  FINANCE_NATIVE_API_BASE as Base } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeIssuerStateSchema, FinanceNativeRecoveredOperationSchema } from '@nessie/schemas/finance-native-operations'
import { SettlementContextSchema, type FinanceNativeSettlementAdapter, type SettlementSnapshot } from './contracts'
import { SettlementRefusal } from './attempts'

const params = (snapshot: SettlementSnapshot) => new URLSearchParams(Object.entries(snapshot)
  .filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])).toString()
type ReviewedBindings = Pick<FinanceNativeSettlementAdapter,
  'reviewFinanceNativeSettlement' | 'recordFinanceNativeSettlement'>
const unavailable = (): never => { throw new SettlementRefusal('unavailable') }
/** Exact owner-14 read URLs. Effects remain unavailable as the canonical context explicitly reports.
 * Owner-03 review/full-commit routes are absent in 14's pinned source. Bind only their real integrated transport.
 * Settlement inventory must first be reconciled to owner-03's truthful settlement-only coverage by the parent.
 */
export const createFinanceNativeSettlementApiAdapter = (api: ApiClient,
  reviewed?: ReviewedBindings): FinanceNativeSettlementAdapter => ({
  context: async () => {
    const context = FinanceNativeTransportContextSchema.parse(await api.get(Base + '/context'))
    if (!context.ledger) return unavailable()
    const canViewIssuer = context.admittedActions.some(pair => pair.resourceType === 'finance_issuer' && pair.action === 'view')
    const issuer = canViewIssuer ? FinanceNativeIssuerStateSchema.nullable().parse(await api.get(Base + '/issuer?'
      + params({ ledgerId: context.ledger.id })))?.configuration.reference ?? null : null
    const admitted = (action: 'create' | 'link' | 'revoke') => context.admittedActions.some(pair =>
      pair.resourceType === 'finance_settlement' && pair.action === action)
    return SettlementContextSchema.parse({ organizationId: context.organizationId, teamId: context.teamId,
      ledgerId: context.ledger.id, issuer, effects: context.effects,
      actions: [...(admitted('create') ? ['settlement.record', 'refund.record'] : []),
        ...(admitted('link') ? ['allocation.create'] : []), ...(admitted('revoke') ? ['allocation.reverse'] : [])] })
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
