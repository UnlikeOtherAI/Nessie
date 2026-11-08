import { commitCreditDocument, creditDocumentIssues, invoiceCreditMinor, prepareCreditDocument } from './credit-documents'
import { invoiceForScreen } from './invoice-identity'
import { financeField, type FinanceCommand, type FinanceTransition } from './finance-records'
import { updateBusiness, minorUnits, invoiceTotals, settlements } from './business-model'
import { updateReceiptDomain } from './receipt-model'

export const reduceInvoiceLifecycle = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId } = command
  const b = session.records.business
  if (nodeId?.startsWith('credit-source-open:')) {
    const doc = b.credits[nodeId.slice('credit-source-open:'.length)]
    if (doc?.source) session = updateReceiptDomain(session, { selectedId: doc.source.receiptId,
      ...doc.source.sourceId ? { intake: { ...session.records.receipts.intake,
        sourceView: { receiptId: doc.source.receiptId, sourceId: doc.source.sourceId, page: 0,
          returnRoute: `invoice_history?invoice=${doc.invoiceId}` } } } : {},
    })
  }
  const id = invoiceForScreen(screen, session)
  const invoice = id ? b.invoices[id] : undefined
  if ((nodeId === 'button_1026' || nodeId === 'button_1027') && invoice) {
    const amount = minorUnits(financeField(session, screen, 'input_1023',
      ((invoiceTotals(invoice).total - invoiceCreditMinor(session, invoice.id)) / 100).toFixed(2)))
    const reason = financeField(session, screen, 'input_1024', 'Project cancelled').trim()
    if (!amount || amount > invoiceTotals(invoice).total - invoiceCreditMinor(session, invoice.id) || !reason) {
      return { session: updateBusiness(session, { error: 'credit' }), destination: screen }
    }
    const draft = prepareCreditDocument(session, invoice, amount, reason)
    const invalid = Object.keys(creditDocumentIssues(session, draft)).length > 0
    session = updateBusiness(session, { creditDraft: draft, error: invalid ? 'creditDocument' : undefined })
    if (invalid) destination = screen
  }
  if ((nodeId === 'button_1774' || nodeId === 'button_3292') && invoice) {
    const record = invoice
    const credit = nodeId === 'button_3292' ? prepareCreditDocument(session, record,
      invoiceTotals(record).total - invoiceCreditMinor(session, record.id), 'Full invoice credit') : b.creditDraft
    if (!credit || credit.invoiceId !== record.id) return { session, destination: 'invoice' }
    session = commitCreditDocument(session, credit)
    if (session.records.business.error) destination = 'invoice_credit'
  }
  if (nodeId === 'button_1864' && invoice) {
    const record = invoice
    if (record.status !== 'issued' || settlements(session, invoice.id).paid > 0) {
      return { session: updateBusiness(session, { error: 'cancelPaid' }), destination: 'invoice_issued' }
    }
    const reason = financeField(session, screen, 'input_1863', 'Created in error').trim()
    if (!reason) return { session: updateBusiness(session, { error: 'credit' }), destination: screen }
    const next = { ...record, status: 'cancelled' as const, cancellationReason: reason,
      history: [...record.history, `Cancelled · ${reason}`] }
    session = updateBusiness(session, { invoices: { ...b.invoices, [record.id]: next }, error: undefined })
  }
  if (nodeId === 'button_3159' && !b.deliveries[(invoice?.id ?? 'inv015') + '-send']) destination = 'agent_send'
  if (nodeId === 'button_3162' && !b.deliveries[(invoice?.id ?? 'inv013') + '-reminder']) destination = 'agent_reminder'
  if (['invoice_credit', 'invoice_credit_review'].includes(screen)
    && destination && !['invoice_credit', 'invoice_credit_review', 'agent_credit', 'agent_request'].includes(destination)) {
    session = updateBusiness(session, { creditDraft: undefined, error: undefined })
    session = { ...session, fields: Object.fromEntries(Object.entries(session.fields)
      .filter(([key]) => !key.startsWith((b.selectedInvoiceId ? b.selectedInvoiceId + ':' : '') + 'invoice_credit:'))) }
  }
  return { session, destination }
}
