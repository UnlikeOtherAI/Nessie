import { FinanceNativeSettlementReviewSchema } from '@nessie/schemas/finance-native-settlement'
import { FinanceNativeMutationResultSchema } from '@nessie/schemas'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { FinanceNativeTransportContextSchema, FinanceNativeTransportDocumentsSchema,
  FinanceSettlementCapabilitiesSchema,
  FINANCE_NATIVE_API_BASE as Base } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeIssuerStateSchema, FinanceNativeRecoveredOperationSchema } from '@nessie/schemas/finance-native-operations'
import { SettlementContextSchema, type FinanceNativeSettlementAdapter, type SettlementSnapshot } from './contracts'
import { SettlementRefusal, type SettlementFailure } from './attempts'

const params = (snapshot: SettlementSnapshot) => new URLSearchParams(Object.entries(snapshot)
  .filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])).toString()
type ReviewedBindings = Pick<FinanceNativeSettlementAdapter,
  'reviewFinanceNativeSettlement' | 'recordFinanceNativeSettlement'>
const unavailable = (): never => { throw new SettlementRefusal('unavailable') }
const refusals: Record<string, SettlementFailure> = {
  ALLOCATION_CAPACITY_EXCEEDED: 'capacity', ALLOCATION_STALE_SEQUENCE: 'conflict',
  ALLOCATION_ALREADY_REVERSED: 'conflict', ALLOCATION_SOURCE_KEY_CONFLICT: 'conflict',
  ALLOCATION_RESULT_ID_CONFLICT: 'conflict', ALLOCATION_INVALID_EFFECTIVE_DATE: 'invalid',
  ALLOCATION_INVALID_HISTORY: 'historical', ALLOCATION_HISTORY_UNAVAILABLE: 'historical',
  ALLOCATION_SOURCE_NOT_FOUND: 'source', ALLOCATION_INCOMPATIBLE_SCOPE: 'source',
  ALLOCATION_EVIDENCE_UNAVAILABLE: 'source', SETTLEMENT_SOURCE_COLLISION: 'conflict',
  SETTLEMENT_SETTLEMENT_COLLISION: 'conflict', SETTLEMENT_CURRENCY_UNSUPPORTED: 'invalid',
  SETTLEMENT_RECEIVED_DATE_INVALID: 'invalid', SETTLEMENT_SOURCE_CHANGED: 'source',
  SETTLEMENT_SOURCE_UNAVAILABLE: 'source', SETTLEMENT_SOURCE_RETENTION_UNAVAILABLE: 'source',
  STALE_ISSUER: 'conflict',
}
/** The kernel replays a committed key before raising any of these, so each proves nothing was recorded. */
const recording = async <T,>(work: Promise<T>): Promise<T> => {
  try { return await work }
  catch (error) {
    const reason = error instanceof ApiClientError && (error.status === 409 || error.status === 404)
      ? refusals[error.code?.replace(/^FINANCE_NATIVE_/, '') ?? ''] : undefined
    if (reason) throw new SettlementRefusal(reason)
    throw error
  }
}
export const createFinanceNativeSettlementApiAdapter = (api: ApiClient,
  reviewed?: ReviewedBindings, readCapabilities?: () => Promise<unknown>,
  entityId?: string | null): FinanceNativeSettlementAdapter => ({
  context: async () => {
    const contextUrl = entityId
      ? Base + '/context?' + new URLSearchParams({ entityId }).toString()
      : Base + '/context'
    const context = FinanceNativeTransportContextSchema.parse(await api.get(contextUrl))
    if (!context.ledger) return unavailable()
    const canViewIssuer = context.admittedActions.some(pair => pair.resourceType === 'finance_issuer' && pair.action === 'view')
    const issuerParams = new URLSearchParams({ ledgerId: context.ledger.id })
    if (entityId) issuerParams.set('entityId', entityId)
    const issuerRead = canViewIssuer
      ? api.get(Base + '/issuer?' + issuerParams.toString()).then(value =>
        FinanceNativeIssuerStateSchema.nullable().parse(value)?.configuration.reference ?? null)
      : Promise.resolve(null)
    const capabilitiesRead = readCapabilities?.().then(value => FinanceSettlementCapabilitiesSchema.parse(value))
      .catch(error => {
        if (error instanceof ApiClientError && error.status === 404) return null
        throw error
      })
    const [issuer, available] = await Promise.all([issuerRead, capabilitiesRead])
    if (available && (available.organizationId !== context.organizationId || available.teamId !== context.teamId
      || available.ledgerId !== context.ledger.id)) return unavailable()
    const actions = available?.actions ?? []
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
    reviewed ? recording(reviewed.recordFinanceNativeSettlement(input))
      : FinanceNativeMutationResultSchema.parse(await recording(api.post(Base + '/settlements', input))),
  allocateFinanceNativeSource: input => recording(api.post(Base + '/allocations', input)),
  reverseFinanceNativeAllocation: input => recording(api.post(Base + '/allocations/reverse', input)),
  recordFinanceNativeRefund: input => recording(api.post(Base + '/refunds', input)),
  recoverFinanceNativeOperation: async ({ key, ...query }) => FinanceNativeRecoveredOperationSchema.parse(
    await api.get(Base + '/operations/' + encodeURIComponent(key) + '?' + new URLSearchParams(query))),
})
