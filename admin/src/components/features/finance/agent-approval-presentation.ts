import { invoiceForScreen } from './invoice-identity'
import { financeMoney, financeParagraph, type FinanceSession } from './finance-records'
import { agentComposer } from './agent-model'
import { agentBack, agentBody, agentButton, agentFacts, agentTable, agentText, agentTitle } from './agent-presentation-nodes'
import { receiptHome } from './receipt-record'
import { getReceipt, receiptMoney } from './receipt-model'
import { invoiceTotals, selectInvoice } from './business-model'
import { invoiceHome } from './invoice-editor'
import { suggestedReminder } from './agent-message'
import { receiptForScreen } from './receipt-editor'
import type { MockNode, MockScreen } from './mock-types'

export const projectAgentApproval = (source: MockScreen, screen: string,
  session: FinanceSession): MockScreen | undefined => {
  const agents = session.records.agents
  if (['agent_review', 'agent_review_queue', 'agent_result'].includes(screen)) {
    const review = agents.review
    if (!review) return agentBody(source, [agentText('agent-review-empty', 'emptySelection'),
      agentButton('agent-select-receipts', 'chooseReceipts', 'receipt_bulk')])
    const body = [agentFacts('agent-review-context', [['actor', review.actor], ['requestId', review.id],
      ['records', review.receiptIds.join(', ')]]), agentText('agent-review-boundary', 'categoryHelp'),
    agentTable('table_1656', ['receipt', 'current', 'proposed'], review.rows.map(row =>
      [`${row.supplier} · ${row.reference}`, row.current, row.proposed]))]
    if (review.completed) body.push(...review.rows.map(row => agentText(`agent-review-outcome-${row.receiptId}`,
      `outcome_${row.outcome}`, { name: `${row.supplier} · ${row.reference}`, category: row.proposed })),
    ...review.rows.flatMap(row => getReceipt(session, row.receiptId)?.status === 'Deleted' ? []
      : [{ ...agentButton(`agent-receipt:${row.receiptId}`, 'reviewReceipt', receiptHome(row.receiptId, session)),
        props: { label: `${row.supplier} · ${row.reference}` } }]))
    else body.push(agentButton('button_1661', 'keepValues', review.origin),
      agentButton('button_1659', 'applyCategories', 'agent_result', true))
    body.push(agentButton('button_1666', 'continueConversation', agentComposer(review.actor)))
    return agentBody(agentBack(source, review.origin), body)
  }
  if (['agent_send', 'agent_sent', 'agent_reminder', 'reminder_sent'].includes(screen)) {
    const reminder = screen === 'agent_reminder' || screen === 'reminder_sent', invoiceId = invoiceForScreen(screen, session)!
    const delivery = session.records.business.deliveries[`${invoiceId}-${reminder ? 'reminder' : 'send'}`]
    const review = agents.messageReviews[invoiceId]
    const invoice = delivery?.invoice ?? review?.invoice ?? selectInvoice(session, invoiceId)
    const subject = delivery?.subject ?? review?.subject ?? (reminder ? `Reminder: invoice ${invoice.reference}`
      : `Invoice ${invoice.reference} from Northstar Studio`)
    const body: MockNode[] = [agentFacts('table_1714', [['actor', delivery?.actor ?? review?.actor ?? agents.actor],
      ['recipient', delivery?.recipient ?? review?.recipient ?? 'accounts@oak.example'], ['subject', subject],
      ['invoice', `${invoice.reference} · ${financeMoney(invoiceTotals(invoice).total / 100, invoice.currency)}`]])]
    if (delivery) body.push(agentText('agent-message-recorded', 'messageRecorded'),
      financeParagraph('agent-approved-body', delivery.message),
      agentButton(reminder ? 'button_2466' : 'button_1723', 'returnToInvoice', reminder ? 'invoice_overdue' : invoiceHome(session)))
    else body.push(agentText('agent-message-review-help', 'messageReviewHelp'),
      ...reminder ? [{ id: 'input_2459', component: 'input', props: { labelKey: 'agentTasks.subject', value: subject } },
        financeParagraph('paragraph_2938', review?.body ?? suggestedReminder(session))] : [],
      { id: reminder ? 'textarea_2939' : 'input_1715', component: 'textarea', props: {
        labelKey: `agentTasks.${reminder ? 'replacement' : 'message'}`, rows: 5,
        value: reminder ? '' : review?.body ?? `Please find invoice ${invoice.reference} attached, due ${invoice.due}.` } },
      agentButton(reminder ? 'button_2463' : 'button_1719', 'cancel', reminder ? 'invoice_overdue' : invoiceHome(session)),
      agentButton(reminder ? 'button_2462' : 'button_1717', 'recordApproval', reminder ? 'reminder_sent' : 'agent_sent', true))
    return agentBody(agentBack(agentTitle(source, delivery ? 'messageReviewed' : 'reviewMessage'),
      reminder ? 'invoice_overdue' : invoiceHome(session)), body)
  }
  if (['agent_xero', 'receipt_xero_sent', 'xero_delivery_failed', 'xero_delivery_uncertain', 'xero_draft_reconnect'].includes(screen)) {
    const review = agents.xeroReview
    const receipt = review ? getReceipt(session, review.receiptId) : receiptForScreen(screen, session)
    const delivery = receipt?.delivery, values = delivery?.values ?? review?.values ?? receipt?.values
    if (!values) return agentBody(source, [agentText('agent-xero-source-missing', 'sourceChanged')])
    const body = [agentFacts('agent-xero-facts', [['actor', delivery?.actor ?? review?.actor ?? agents.actor],
      ['requestId', delivery?.id ?? '—'], ['source', `${receipt?.id} · revision ${delivery?.sourceRevision ?? review?.revision ?? receipt?.revision}`],
      ['supplier', values.supplier], ['reference', values.reference], ['original', delivery?.filename ?? review?.filename ?? '—'],
      ['net', receiptMoney(values.net, values.currency)], ['tax', receiptMoney(values.tax, values.currency)],
      ['total', receiptMoney(values.total, values.currency)], ['connection', delivery?.connectionId ?? review?.connectionId ?? 'northstar-xero']])]
    body.push(agentText('agent-xero-status', delivery?.status === 'created' ? 'xeroRecorded'
      : delivery?.status === 'uncertain' ? 'xeroUncertain' : delivery?.status === 'failed' ? 'xeroFailed' : 'xeroReviewHelp'))
    if (screen === 'xero_draft_reconnect') body.push(agentButton('button_3184', 'reviewRequest', 'agent_xero', true))
    else if (delivery?.status === 'created') body.push(agentButton('agent-xero-readback', 'reviewRequest', 'receipt_xero_sent', true))
    else {
      const needsConnectionReview = delivery?.status === 'failed' && !delivery.connectionReviewed
      body.push(...needsConnectionReview ? [agentButton('button_3182', 'reviewConnection', 'xero_draft_reconnect', true)]
        : [agentButton(delivery?.status === 'uncertain' ? 'button_3165' : 'button_2517',
          delivery ? 'checkRequest' : 'recordRequest', 'receipt_xero_sent', true)],
      agentButton('agent-xero-review-again', 'reviewCurrentSource', 'agent_xero'))
    }
    body.push(agentButton('button_2518', 'keepInNessie', receipt ? receiptHome(receipt.id, session) : 'receipts'))
    return agentBody(agentBack(agentTitle(source, 'reviewXeroRequest'),
      receipt ? receiptHome(receipt.id, session) : 'receipts'), body)
  }
  return undefined
}
