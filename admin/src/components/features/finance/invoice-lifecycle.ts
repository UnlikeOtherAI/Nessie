import { invoiceForScreen } from './invoice-identity'
import { financeField, type FinanceCommand, type FinanceTransition } from './finance-records'
import { updateBusiness, minorUnits, invoiceTotals, settlements } from './business-model'

export const reduceInvoiceLifecycle = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId } = command
  const b = session.records.business
  const id = invoiceForScreen(screen, session)
  const invoice = id ? b.invoices[id] : undefined
  if ((nodeId === 'button_1026' || nodeId === 'button_1027') && invoice) {
    const amount = minorUnits(financeField(session, screen, 'input_1023',
      ((invoiceTotals(invoice).total - invoice.credit) / 100).toFixed(2)))
    const reason = financeField(session, screen, 'input_1024', 'Project cancelled').trim()
    if (!amount || amount > invoiceTotals(invoice).total - invoice.credit || !reason) {
      return { session: updateBusiness(session, { error: 'credit' }), destination: screen }
    }
    session = updateBusiness(session, { creditDraft: { id: `credit-${invoice.id}-${invoice.history.length}`, invoiceId: invoice.id, amount, reason },
      error: undefined })
  }
  if ((nodeId === 'button_1774' || nodeId === 'button_3292') && invoice) {
    const record = invoice
    const credit = nodeId === 'button_3292' ? { id: 'full-credit-' + record.id, invoiceId: record.id,
      amount: invoiceTotals(record).total - record.credit, reason: 'Full invoice credit' } : b.creditDraft
    if (!credit || credit.invoiceId !== record.id || record.status !== 'issued' || record.lastCreditId === credit.id || credit.amount <= 0
      || credit.amount > invoiceTotals(record).total - record.credit) {
      return { session, destination: 'invoice' }
    }
    session = updateBusiness(session, { invoices: { ...b.invoices, [record.id]: { ...record,
      credit: record.credit + credit.amount, creditReason: credit.reason, lastCreditId: credit.id,
      history: [...record.history, `Credit · ${(credit.amount / 100).toFixed(2)} ${record.currency} · ${credit.reason}`] } },
    error: undefined })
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
