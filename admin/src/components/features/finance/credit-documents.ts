import { creditLineIssues, creditLineTotal, prepareCreditLines, type CreditLineDifference } from './credit-lines'
import { emptyTaxDocument, taxDocumentFields, taxDocumentIssues, type TaxDocumentReview } from './tax-document'
import { invoiceTotals, updateBusiness, validDate, type Invoice, type InvoiceId } from './business-model'
import { financeField, type FinanceSession } from './finance-records'

export type CreditDocument = {
  id: string; reference: string; invoiceId: InvoiceId; original: Invoice
  date: string; reason: string; currency: string; totalMinor: number
  taxReview: 'pending' | 'reviewed'; netMinor?: number; taxMinor?: number
  lines?: CreditLineDifference[]; document?: TaxDocumentReview
  source?: { receiptId: string; revision: number; sourceId?: string }
}
export type CreditDraft = {
  id: string; invoiceId: InvoiceId; amount: number; reason: string; document: CreditDocument
}
export const invoiceCredits = (session: FinanceSession, id: InvoiceId): CreditDocument[] =>
  Object.values(session.records.business.credits).filter(item => item.invoiceId === id)
export const invoiceCreditMinor = (session: FinanceSession, id: InvoiceId): number =>
  invoiceCredits(session, id).reduce((sum, item) => sum - item.totalMinor, 0)
export const invoiceCreditReason = (session: FinanceSession, id: InvoiceId): string =>
  invoiceCredits(session, id).at(-1)?.reason ?? ''
export const nextCreditReference = (session: FinanceSession): string =>
  `CN-${String(session.records.business.creditSequence).padStart(3, '0')}`

export const creditTaxDocument = (session: FinanceSession, invoice: Invoice): TaxDocumentReview => {
  const source = invoice.document
  const doc = emptyTaxDocument({ sellerName: source?.sellerName ?? invoice.issuer.input_2473 ?? '',
    sellerAddress: source?.sellerAddress ?? invoice.issuer.input_2474 ?? '',
    sellerTaxId: source?.sellerTaxId ?? invoice.issuer.input_2475 ?? '', buyerName: source?.buyerName ?? 'Oak & Co',
    buyerAddress: source?.buyerAddress ?? '', buyerTaxId: source?.buyerTaxId ?? '', originalReference: invoice.reference })
  for (const [id, key] of Object.entries(taxDocumentFields)) doc[key] = financeField(session, 'invoice_credit', id, doc[key])
  doc.originalReference = invoice.reference
  return doc
}

export const prepareCreditDocument = (session: FinanceSession, invoice: Invoice,
  amount: number, reason: string): CreditDraft => {
  const field = (id: string, initial = '') => financeField(session, 'invoice_credit', id, initial)
  const reviewed = field('credit-tax-reviewed', 'false') === 'true'
  const lines = reviewed ? prepareCreditLines(session, invoice) : []
  const net = creditLineTotal(lines, 'netMinor'), tax = creditLineTotal(lines, 'taxMinor')
  const sourceId = field('credit-source'), source = session.records.receipts.byId[sourceId]
  return { id: `credit-${invoice.id}-${session.records.business.creditSequence}`, invoiceId: invoice.id, amount, reason,
    document: { id: `credit-${invoice.id}-${session.records.business.creditSequence}`,
      reference: field('credit-reference', nextCreditReference(session)).trim(), invoiceId: invoice.id,
      original: structuredClone(invoice), date: field('credit-date', '2026-11-07'), reason,
      currency: invoice.currency, totalMinor: -amount, taxReview: reviewed ? 'reviewed' : 'pending',
      ...reviewed ? { netMinor: net, taxMinor: tax, lines } : {},
      document: creditTaxDocument(session, invoice),
      ...sourceId ? { source: { receiptId: sourceId, revision: source?.revision ?? -1,
        sourceId: source?.sourceId } } : {},
    } }
}
export const creditDocumentIssues = (session: FinanceSession, draft: CreditDraft): Record<string, string> => {
  const doc = draft.document
  const prior = invoiceCredits(session, doc.invoiceId).filter(item => item.id !== doc.id)
    .flatMap(item => item.lines ?? [])
  const source = doc.source && session.records.receipts.byId[doc.source.receiptId]
  const clash = Object.values(session.records.business.credits).some(item => item.id !== doc.id
    && item.reference.trim().toUpperCase() === doc.reference.toUpperCase())
    || Object.values(session.records.business.invoices).some(item => item.reference.trim().toUpperCase()
      === doc.reference.toUpperCase())
  return {
    ...doc.taxReview === 'reviewed' ? creditLineIssues(doc.original, doc.lines, prior) : {},
    ...doc.document && doc.document.regime !== 'unreviewed' && doc.taxReview !== 'reviewed'
      ? { 'credit-tax-reviewed': 'creditDocuments.breakdownRequired' } : {},
    ...taxDocumentIssues(doc.document, { issueDate: doc.date, currency: doc.currency, credit: true,
      tax: doc.taxMinor === undefined ? '' : (-doc.taxMinor / 100).toFixed(2) }),
    ...!doc.reference || clash ? { 'credit-reference': 'creditDocuments.referenceError' } : {},
    ...!validDate(doc.date) || doc.date < doc.original.issued ? { 'credit-date': 'creditDocuments.dateError' } : {},
    ...doc.taxReview === 'reviewed' && (doc.netMinor === undefined || doc.taxMinor === undefined
      || !Number.isSafeInteger(doc.netMinor) || !Number.isSafeInteger(doc.taxMinor)
      || doc.netMinor > 0 || doc.taxMinor > 0
      || !Number.isSafeInteger(doc.netMinor + doc.taxMinor) || doc.netMinor + doc.taxMinor !== doc.totalMinor
      || creditLineTotal(doc.lines ?? [], 'netMinor') !== doc.netMinor
      || creditLineTotal(doc.lines ?? [], 'taxMinor') !== doc.taxMinor)
      ? { 'credit-net': 'creditDocuments.breakdownError', 'credit-tax': 'creditDocuments.breakdownError' } : {},
    ...doc.source && (!source || ['Deleted', 'Duplicate'].includes(source.status)
      || source.revision !== doc.source.revision
      || doc.source.sourceId && !source.sources.some(item => item.id === doc.source!.sourceId && item.available))
      ? { 'credit-source': 'creditDocuments.sourceError' } : {},
  }
}
/** A credit changes the obligation only. Its immutable document is the sole credit authority. */
export const commitCreditDocument = (session: FinanceSession, draft: CreditDraft): FinanceSession => {
  const b = session.records.business, invoice = b.invoices[draft.invoiceId]
  if (Object.hasOwn(b.credits, draft.id)) return session
  if (!invoice || invoice.deleted || invoice.status !== 'issued' || !draft.reason.trim()
    || !Number.isSafeInteger(draft.amount) || draft.amount <= 0 || draft.document.totalMinor !== -draft.amount
    || draft.document.invoiceId !== draft.invoiceId || draft.document.id !== draft.id
    || draft.document.reason !== draft.reason || draft.document.currency !== invoice.currency
    || !['pending', 'reviewed'].includes(draft.document.taxReview)
    || draft.amount > invoiceTotals(invoice).total - invoiceCreditMinor(session, invoice.id)
    || Object.keys(creditDocumentIssues(session, draft)).length) return updateBusiness(session, { error: 'creditDocument' })
  const facts = (record: Invoice) => JSON.stringify({ ...record, history: undefined })
  if (facts(invoice) !== facts(draft.document.original)) return updateBusiness(session, { error: 'creditDocument' })
  return updateBusiness(session, { credits: { ...b.credits, [draft.id]: structuredClone(draft.document) },
    creditSequence: b.creditSequence + 1, error: undefined,
    invoices: { ...b.invoices, [invoice.id]: { ...invoice,
      history: [...invoice.history, `${draft.document.reference} · ${draft.document.date} · ${draft.reason}`] } } })
}
