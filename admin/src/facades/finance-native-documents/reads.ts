import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { NativeDocumentInventorySchema, NativeDocumentDetailSchema, NativeDocumentBalanceSchema,
  NativeCreditCapacitySchema, NativeDocumentReceiptSchema, NativeDocumentSnapshotSchema, NativeDocumentFilterSchema,
  NativeDocumentKindSchema, type FinanceNativeDocumentsReader, type NativeDocumentInventoryRequest,
  type NativeDocumentRequest, type NativeDocumentDetailRead, type NativeDocumentSnapshot } from './contracts'
import { documentAtPoint, matchesNativePoint, sameNativeClient, sameNativePoint, nativeSnapshot } from './model'

const requireRead = (valid: boolean): void => { if (!valid) throw new Error('Invalid native Finance read') }
const sameMoney = (a: { currency: string; amount: string }, b: { currency: string; amount: string }): boolean =>
  a.currency === b.currency && a.amount.split('.')[0] === b.amount.split('.')[0]
    && (a.amount.split('.')[1] ?? '').padEnd(3, '0') === (b.amount.split('.')[1] ?? '').padEnd(3, '0')
export const useNativeDocumentInventory = (reader: FinanceNativeDocumentsReader,
  input: NativeDocumentInventoryRequest, enabled: boolean) => {
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['native-documents', input], async () => {
    NativeDocumentSnapshotSchema.parse(input.snapshot); NativeDocumentKindSchema.parse(input.kind)
    if (input.filter) NativeDocumentFilterSchema.parse(input.filter)
    const data = NativeDocumentInventorySchema.parse(await reader.listDocuments(input))
    requireRead(matchesNativePoint(data.snapshot, input.snapshot, admission.organizationId, admission.teamId)
      && sameNativePoint(data.snapshot, data.coverage.point)
      && data.page.throughSequence === data.snapshot.throughSequence
      && data.page.documents.length <= input.limit
      && (data.page.coverage === 'page') === Boolean(data.nextCursor)
      && (data.page.nextAfterId !== null) === Boolean(data.nextCursor)
      && (input.filter === null ? data.filter === null : Boolean(data.filter
        && input.filter.basis === data.filter.basis && sameNativeClient(input.filter.client, data.filter.client))))
    requireRead(data.page.documents.every(document => document.kind === input.kind
      && documentAtPoint(document, data.snapshot) && (!input.filter || sameNativeClient(input.filter.client,
        input.filter.basis === 'economic_debtor' ? document.economicDebtor : document.association.client))))
    return data
  }, enabled)
}
export const useNativeDocument = (reader: FinanceNativeDocumentsReader, input: NativeDocumentRequest,
  enabled: boolean) => {
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['native-document', input], async () => {
    NativeDocumentSnapshotSchema.parse(input.snapshot); NativeDocumentKindSchema.parse(input.kind)
    const data = NativeDocumentDetailSchema.parse(await reader.getDocument(input))
    const { value, event, associationEvent, dueDate } = data.document
    const point = data.coverage.point
    requireRead(matchesNativePoint(point, input.snapshot, admission.organizationId, admission.teamId)
      && value.id === input.documentId && value.kind === input.kind && documentAtPoint(value, point)
      && event.entityId === value.id && event.operationId === value.operationId
      && event.kind === (value.kind === 'invoice' ? 'invoice.issue' : 'credit.issue')
      && event.ledgerId === point.ledgerId && associationEvent.ledgerId === point.ledgerId
      && BigInt(event.sequence) <= BigInt(point.throughSequence)
      && BigInt(associationEvent.sequence) <= BigInt(point.throughSequence)
      && event.knownAt <= point.knownThrough && event.effectiveAt <= point.effectiveThrough
      && associationEvent.knownAt <= point.knownThrough && associationEvent.effectiveAt <= point.effectiveThrough
      && dueDate === (value.content.dueDate?.value ?? null))
    return data
  }, enabled)
}
/** Financial domains remain independent: a refused balance never hides an admitted document. */
export const useNativeDocumentAmounts = (reader: FinanceNativeDocumentsReader,
  detail: NativeDocumentDetailRead | undefined, enabled: boolean) => {
  return useFinancePageRead(['native-document-amounts', detail?.document.value.id, detail?.coverage.point], async () => {
    if (!detail) throw new Error('Native document missing')
    const value = detail.document.value; const snapshot = nativeSnapshot(detail.coverage.point)
    const gross = { currency: value.calculation.currency, amount: value.calculation.grossAmount }
    if (value.kind === 'invoice') {
      const data = NativeDocumentBalanceSchema.parse(await reader.getInvoiceBalance({ snapshot, invoiceId: value.id }))
      requireRead(sameNativePoint(data.coverage.point, detail.coverage.point)
        && data.document.value.id === value.id && data.document.value.evidenceHash === value.evidenceHash
        && data.balance.invoiceId === value.id && data.balance.throughSequence === snapshot.throughSequence
        && sameMoney(data.balance.gross, gross))
      return { kind: 'invoice' as const, data }
    }
    const data = NativeCreditCapacitySchema.parse(await reader.getSourceCapacity({ snapshot,
      source: { kind: 'credit', creditId: value.id } }))
    requireRead(sameNativePoint(data.coverage.point, detail.coverage.point)
      && data.record.value.id === value.id && data.record.value.kind === 'credit'
      && data.record.value.evidenceHash === value.evidenceHash && data.capacity.source.kind === 'credit'
      && data.capacity.source.creditId === value.id && data.capacity.throughSequence === snapshot.throughSequence
      && sameMoney(data.capacity.original, gross))
    return { kind: 'credit' as const, data }
  }, enabled && Boolean(detail))
}
export const useNativeDocumentReceipt = (reader: FinanceNativeDocumentsReader,
  snapshot: NativeDocumentSnapshot, operationId: string, enabled: boolean) => {
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['native-document-receipt', snapshot, operationId], async () => {
    const data = NativeDocumentReceiptSchema.parse(await reader.getOperation({ snapshot, operationId }))
    requireRead(matchesNativePoint(data.snapshot, snapshot, admission.organizationId, admission.teamId)
      && (data.receipt ? data.absence === null && data.receipt.id === operationId
        && data.receipt.ledgerId === snapshot.ledgerId
        && BigInt(data.receipt.sequence) <= BigInt(data.snapshot.throughSequence)
        && data.receipt.knownAt <= data.snapshot.knownThrough
        && data.receipt.effectiveAt <= data.snapshot.effectiveThrough
        : data.absence === 'no_committed_receipt_in_snapshot'))
    return data
  }, enabled)
}
