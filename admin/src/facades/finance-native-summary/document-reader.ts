import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { FINANCE_NATIVE_API_BASE, FinanceNativeTransportInventoryQuerySchema,
  FinanceNativeTransportSnapshotSchema, FinanceNativeTransportCapacityQuerySchema } from '@nessie/schemas/finance-native-transport'
import { NativeDocumentKindSchema, type FinanceNativeDocumentsReader } from '../finance-native-documents/contracts'
import { nativeSnapshotQuery } from './reads'

/** Adapt actual injected document reader ports to the strict owner-14 HTTP seams. */
export const createFinanceNativeDocumentsHttpReader = (api: ApiClient,
  operation?: FinanceNativeDocumentsReader['getOperation']): FinanceNativeDocumentsReader => ({
  listDocuments: ({ kind, ...input }) => api.post(FINANCE_NATIVE_API_BASE
    + (NativeDocumentKindSchema.parse(kind) === 'invoice' ? '/invoices/query' : '/credits/query'), FinanceNativeTransportInventoryQuerySchema.parse(input)),
  getDocument: ({ kind, documentId, snapshot }) => api.get(FINANCE_NATIVE_API_BASE
    + (kind === 'invoice' ? '/invoices/' : '/credits/') + encodeURIComponent(documentId)
    + '?' + nativeSnapshotQuery(FinanceNativeTransportSnapshotSchema.parse(snapshot))),
  getInvoiceBalance: ({ invoiceId, snapshot }) => api.get(FINANCE_NATIVE_API_BASE
    + '/invoices/' + encodeURIComponent(invoiceId) + '/balance?'
    + nativeSnapshotQuery(FinanceNativeTransportSnapshotSchema.parse(snapshot))),
  getSourceCapacity: input => api.post(FINANCE_NATIVE_API_BASE + '/allocations/query',
    FinanceNativeTransportCapacityQuerySchema.parse(input)),
  // Owner 10 requests an operation id. The current recovery URL needs its original key AND action.
  // These are different identities; never put an operation id in the key route or invent an absence receipt.
  getOperation: input => operation ? operation(input)
    : Promise.reject(new ApiClientError('Native operation-id reader unavailable', 'FINANCE_NATIVE_UNAVAILABLE', 503)),
})
