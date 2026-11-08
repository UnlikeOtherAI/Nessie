import { invoiceForScreen } from './invoice-identity'
import { financeField, financeMoney, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { invoiceTotals, selectInvoice, settlements, updateBusiness, type InvoiceId } from './business-model'
import { withAgent, type MessageReview } from './agent-model'
import { freezeReport } from './report-model'

export const suggestedReminder = (session: FinanceSession): string => {
  const invoice = selectInvoice(session, invoiceForScreen('agent_reminder', session)!)
  return `Invoice ${invoice.reference} for ${financeMoney(settlements(session, invoice.id).due / 100, invoice.currency)}`
    + ` was due on ${invoice.due}. Please let us know when we can expect payment.`
}
export const beginMessageReview = (session: FinanceSession, invoiceId: InvoiceId,
  reminder = invoiceId === 'inv013'): FinanceSession => {
  const invoice = selectInvoice(session, invoiceId)
  const review: MessageReview = { invoice: structuredClone(invoice), actor: session.records.agents.actor,
    recipient: 'accounts@oak.example', subject: reminder ? `Reminder: invoice ${invoice.reference}`
      : `Invoice ${invoice.reference} from Northstar Studio`, body: reminder ? suggestedReminder(session)
        : `Please find invoice ${invoice.reference} attached, due ${invoice.due}.` }
  return withAgent(session, { messageReviews: { ...session.records.agents.messageReviews,
    [invoiceId]: freezeReport(review) }, error: undefined })
}
export const reduceReviewedMessage = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId = '' } = command
  const sending = ['button_1717', 'button_3443', 'button_2462'].includes(nodeId)
  const reminder = nodeId === 'button_2462' || ['agent_reminder', 'reminder_failed', 'reminder_uncertain',
    'reminder_mailbox_reconnect'].includes(screen) || destination === 'agent_reminder'
  const legacyId: InvoiceId = reminder ? 'inv013' : 'inv015'
  const invoiceId = invoiceForScreen(screen, session) ?? invoiceForScreen(destination ?? '', session) ?? legacyId
  const key = `${invoiceId}-${reminder ? 'reminder' : 'send'}`
  const existing = session.records.business.deliveries[key]
  if (['agent_send', 'agent_reminder'].includes(destination ?? '') && !existing
    && !['invoice_delivery_uncertain', 'invoice_delivery_failed', 'invoice_mailbox_reconnect',
      'reminder_failed', 'reminder_uncertain', 'reminder_mailbox_reconnect'].includes(screen)) {
    session = beginMessageReview(session, invoiceId, reminder)
  }
  if (sending && !existing) {
    if (!session.records.agents.messageReviews[invoiceId]) session = beginMessageReview(session, invoiceId, reminder)
    const review = session.records.agents.messageReviews[invoiceId]!
    const invoice = selectInvoice(session, invoiceId)
    const fail = (error: string): FinanceTransition => ({ session: withAgent(session,
      { error: { screen, key: error } }), destination: screen })
    if (review.actor !== session.records.agents.actor || invoice.deleted
      || invoice.status !== 'issued' || settlements(session, invoiceId).due === 0
      || JSON.stringify(invoice) !== JSON.stringify(review.invoice)) return fail('sourceChanged')
    const subject = reminder ? financeField(session, screen, 'input_2459', review.subject) : review.subject
    const replacement = financeField(session, screen, 'textarea_2939', '')
    const message = reminder ? replacement === '' ? review.body : replacement
      : financeField(session, screen, 'input_1715', review.body)
    if (!subject.trim()) return fail('subjectRequired')
    if (!message.trim()) return fail('messageRequired')
    const delivery = freezeReport({ id: key, invoiceId, subject, message, recipient: review.recipient,
      reference: invoice.reference, currency: invoice.currency, amount: invoiceTotals(invoice).total,
      outcome: 'sent' as const, localOnly: true as const, actor: review.actor, invoice: structuredClone(review.invoice) })
    const b = session.records.business
    session = updateBusiness(session, { error: undefined, deliveries: { ...b.deliveries, [key]: delivery },
      invoices: { ...b.invoices, [invoiceId]: { ...invoice,
        history: [...invoice.history, `Reviewed locally · ${subject} · ${message}`] } } })
    session = withAgent(session, { error: undefined })
    session = { ...session, state: { ...session.state, invoice_015_sent: Boolean(session.records.business.deliveries['inv015-send']) } }
  }
  if (sending) destination = reminder ? 'reminder_sent' : 'agent_sent'
  if (['button_1719', 'button_8363', 'button_2463', 'button_10369'].includes(nodeId) && !existing) {
    const fields = { ...session.fields }
    for (const id of reminder ? ['input_2459', 'textarea_2939'] : ['input_1715']) {
      delete fields[`${session.records.business.selectedInvoiceId ? invoiceId + ':' : ''}${screen}:${id}`]
    }
    session = { ...session, fields }
    const reviews = { ...session.records.agents.messageReviews }; delete reviews[invoiceId]
    session = withAgent(session, { messageReviews: reviews, error: undefined })
  }
  // Reconciliation only reads the existing local reviewed decision; it cannot manufacture a send.
  if (nodeId === 'button_3159' || nodeId === 'button_3162') destination = existing
    ? reminder ? 'reminder_sent' : 'agent_sent' : reminder ? 'agent_reminder' : 'agent_send'
  if (screen === 'agent_sent' && nodeId === 'button_8380') destination = 'invoice_015_current'
  return { session, destination }
}
