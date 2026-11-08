import { selectInvoiceEditor, type Invoice } from './business-model'
import type { FinanceSession } from './finance-records'
import { emptyTaxDocument, taxDocumentFields, type TaxDocumentReview } from './tax-document'

export const invoiceTaxDocument = (session: FinanceSession,
  invoice = selectInvoiceEditor(session).draft): TaxDocumentReview =>
  invoice.document ?? emptyTaxDocument({ sellerName: invoice.issuer.input_2473 ?? '',
    sellerAddress: invoice.issuer.input_2474 ?? '', sellerTaxId: invoice.issuer.input_2475 ?? '', buyerName: 'Oak & Co' })
export const invoiceTaxFieldValues = (session: FinanceSession): Record<string, string> => {
  const document = invoiceTaxDocument(session)
  return Object.fromEntries(Object.entries(taxDocumentFields).map(([id, key]) => [id, document[key]]))
}
export const editInvoiceTaxDocument = (session: FinanceSession, invoice: Invoice,
  id: string, value: string): Invoice | undefined => taxDocumentFields[id]
  ? { ...invoice, document: { ...invoiceTaxDocument(session, invoice), [taxDocumentFields[id]]: value } } : undefined
