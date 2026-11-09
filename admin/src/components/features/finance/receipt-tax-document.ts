import type { FinanceSession } from './finance-records'
import { selectSupplier } from './business-model'
import { emptyTaxDocument, taxDocumentFields, taxDocumentIssues, type TaxDocumentReview } from './tax-document'
import { receiptForScreen, receiptDraftValues, receiptFields } from './receipt-editor'
import { updateReceiptDomain, type ReceiptFields } from './receipt-model'

export const receiptTaxDocument = (session: FinanceSession, screen: string): TaxDocumentReview => {
  const receipt = receiptForScreen(screen, session), values = receiptDraftValues(screen, session)
  const supplier = selectSupplier(session, values.supplierId)
  const settings = session.records.business.settings
  return session.records.receipts.drafts[receipt.id]?.document ?? receipt.document ?? emptyTaxDocument({
    sellerName: values.supplier, sellerAddress: supplier?.address ?? '', sellerTaxId: supplier?.taxNumber ?? '',
    buyerName: settings.input_2473 ?? '', buyerAddress: settings.input_2474 ?? '', buyerTaxId: settings.input_2475 ?? '',
  })
}
export const editReceiptTaxDocument = (session: FinanceSession, screen: string,
  id: string, value: string): FinanceSession | undefined => {
  const key = taxDocumentFields[id]
  if (!key || !receiptFields[screen]) return undefined
  const receipt = receiptForScreen(screen, session)
  if (receipt.status === 'Deleted') return session
  const document = { ...receiptTaxDocument(session, screen), [key]: value }
  if (key === 'originalReceiptId') {
    const original = session.records.receipts.byId[value]
    document.originalDocument = original ? { id: original.id, revision: original.revision,
      reference: original.values.reference, currency: original.values.currency,
      net: original.values.net, tax: original.values.tax, total: original.values.total } : undefined
    document.originalReference = original?.values.reference ?? ''
    document.originalRevision = original ? String(original.revision) : ''
  }
  if (key === 'originalReference' && document.originalDocument?.reference !== value) {
    document.originalReceiptId = ''; document.originalRevision = ''; document.originalDocument = undefined
  }
  return updateReceiptDomain(session, { drafts: { ...session.records.receipts.drafts, [receipt.id]: {
    ...session.records.receipts.drafts[receipt.id], values: receiptDraftValues(screen, session),
    errors: {}, document, documentErrors: {},
  } } })
}
export const receiptTaxIssues = (session: FinanceSession, screen: string,
  values: ReceiptFields): Record<string, string> => {
  const receipt = receiptForScreen(screen, session), document = receiptTaxDocument(session, screen)
  const errors = taxDocumentIssues(document, { issueDate: values.date, currency: values.currency,
    tax: values.tax, credit: values.type === 'Credit note' })
  if (document.regime !== 'unreviewed' && document.originalReceiptId) {
    const original = session.records.receipts.byId[document.originalReceiptId]
    if (!original || original.id === receipt.id || ['Deleted', 'Duplicate'].includes(original.status)
      || original.revision !== document.originalDocument?.revision) {
      errors['tax-document-originalReceiptId'] = 'taxDocuments.originalError'
    }
  }
  return errors
}
