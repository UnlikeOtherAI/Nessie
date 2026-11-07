import { financeField, type FinanceCommand, type FinanceTransition } from './finance-records'
import { updateBusiness, minorUnits, invoiceTotals, settlements, selectInvoice } from './business-model'

export const reduceInvoiceLifecycle = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId } = command
  const b = session.records.business
  if (nodeId === 'button_1026' || nodeId === 'button_1027') {
    const amount = minorUnits(financeField(session, screen, 'input_1023', '1200.00'))
    const reason = financeField(session, screen, 'input_1024', 'Project cancelled').trim()
    if (!amount || amount > invoiceTotals(b.invoices.inv014).total - b.invoices.inv014.credit || !reason) {
      return { session: updateBusiness(session, { error: 'credit' }), destination: screen }
    }
    session = updateBusiness(session, { creditDraft: { id: `credit-${b.invoices.inv014.history.length}`, amount, reason },
      error: undefined })
  }
  if (nodeId === 'button_1774' || nodeId === 'button_3292') {
    const record = b.invoices.inv014
    const credit = nodeId === 'button_3292' ? { id: 'full-credit',
      amount: invoiceTotals(record).total - record.credit, reason: 'Full invoice credit' } : b.creditDraft
    if (!credit || record.lastCreditId === credit.id || credit.amount <= 0
      || credit.amount > invoiceTotals(record).total - record.credit) {
      return { session, destination: 'invoice' }
    }
    session = updateBusiness(session, { invoices: { ...b.invoices, inv014: { ...record,
      credit: record.credit + credit.amount, creditReason: credit.reason, lastCreditId: credit.id,
      history: [...record.history, `Credit · ${(credit.amount / 100).toFixed(2)} ${record.currency} · ${credit.reason}`] } },
    error: undefined })
  }
  if (nodeId === 'button_1864') {
    const record = b.invoices.inv015
    if (record.status !== 'issued' || settlements(session, 'inv015').paid > 0) {
      return { session: updateBusiness(session, { error: 'cancelPaid' }), destination: 'invoice_issued' }
    }
    const reason = financeField(session, screen, 'input_1863', 'Created in error').trim()
    if (!reason) return { session: updateBusiness(session, { error: 'credit' }), destination: screen }
    const next = { ...record, status: 'cancelled' as const, cancellationReason: reason,
      history: [...record.history, `Cancelled · ${reason}`] }
    session = updateBusiness(session, { invoices: { ...b.invoices, inv015: next }, error: undefined })
  }
  const sending = nodeId === 'button_1717' || nodeId === 'button_3443' || nodeId === 'button_2462'
  if (sending) {
    const invoiceId = nodeId === 'button_2462' ? 'inv013' : 'inv015'
    const record = selectInvoice(session, invoiceId)
    const id = `${invoiceId}-${nodeId === 'button_2462' ? 'reminder' : 'send'}`
    if (record.status !== 'issued' || settlements(session, invoiceId).due === 0) {
      return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
    }
    if (!b.deliveries[id]) {
      const subject = nodeId === 'button_2462' ? financeField(session, screen, 'input_2459', `Reminder: invoice ${record.reference}`)
        : `Invoice ${record.reference} from Northstar Studio`
      const message = nodeId === 'button_2462' ? financeField(session, screen, 'textarea_2939', '')
        || `Please arrange payment of ${record.reference}.` : financeField(session, screen, 'input_1715',
          `Please find invoice ${record.reference} attached, due ${record.due}.`)
      if (!subject.trim() || !message.trim()) return { session: updateBusiness(session, { error: 'delivery' }), destination: screen }
      session = updateBusiness(session, { deliveries: { ...b.deliveries, [id]: { id, invoiceId, subject, message,
        recipient: 'accounts@oak.example', reference: record.reference, currency: record.currency,
        amount: invoiceTotals(record).total, outcome: 'sent' } },
        invoices: { ...b.invoices, [invoiceId]: { ...record, history: [...record.history, `Sent · ${subject} · ${message}`] } },
        error: undefined })
    }
  }
  if (nodeId === 'button_3159' && !b.deliveries['inv015-send']) destination = 'agent_send'
  if (nodeId === 'button_3162' && !b.deliveries['inv013-reminder']) destination = 'agent_reminder'
  return { session, destination }
}
