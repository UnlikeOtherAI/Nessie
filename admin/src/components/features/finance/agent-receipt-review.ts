import type { FinanceSession } from './finance-records'
import { commitReceiptCategory } from './receipt-category'
import { getReceipt } from './receipt-model'
import { selectedReceiptIds } from './receipt-collections'
import { withAgent, type CategoryProposal } from './agent-model'
import { freezeReport } from './report-model'

const categories: Record<string, string> = { office: 'Office supplies', 'office-email': 'Office supplies',
  eurotrain: 'Travel', internet: 'Utilities', harbour: 'Meals', damaged: 'Office supplies', locked: 'Office supplies' }
export const agentQueueReceiptIds = (session: FinanceSession): string[] =>
  Object.values(session.records.receipts.byId).filter(row => row.status === 'Needs review'
    && (row.id !== 'office-email' || session.records.receipts.duplicate.kind === 'separate')).map(row => row.id)
export const beginAgentReceiptReview = (session: FinanceSession, queue: boolean): FinanceSession => {
  const ids = queue ? agentQueueReceiptIds(session) : selectedReceiptIds(session)
  if (!ids.length) return withAgent(session, { error: { screen: queue ? 'agent_review_queue' : 'agent_review',
    key: 'emptySelection' }, review: undefined })
  const rows: CategoryProposal[] = ids.flatMap(id => {
    const receipt = getReceipt(session, id)
    return !receipt || ['Deleted', 'Duplicate'].includes(receipt.status) ? [] : [{ receiptId: id,
      revision: receipt.revision, supplier: receipt.values.supplier, reference: receipt.values.reference,
      current: receipt.values.category, proposed: receipt.status === 'Ready' ? receipt.values.category
        : categories[id] ?? receipt.values.category }]
  })
  const agents = session.records.agents
  return withAgent(session, { error: undefined, review: freezeReport({ id: `receipt-review-${session.epoch}-${agents.nextId}`,
    actor: agents.actor, origin: queue ? 'review_queue' : 'receipt_bulk', receiptIds: [...ids], rows, completed: false }),
    nextId: agents.nextId + 1 })
}
export const approveAgentReceiptReview = (session: FinanceSession): FinanceSession => {
  const review = session.records.agents.review
  if (!review || review.completed) return session
  if (review.actor !== session.records.agents.actor) return withAgent(session,
    { error: { screen: 'agent_review', key: 'sourceChanged' } })
  const rows = review.rows.map(row => {
    const receipt = getReceipt(session, row.receiptId)
    if (!receipt || ['Deleted', 'Duplicate'].includes(receipt.status)) return { ...row, outcome: 'retired' as const }
    // The authored Eurotrain proposal deliberately requires individual review. It is never silently overwritten.
    if (row.receiptId === 'eurotrain') return { ...row, outcome: 'conflict' as const }
    const result = commitReceiptCategory(session, row.receiptId, row.proposed, row.revision)
    session = result.session
    return { ...row, outcome: result.outcome }
  })
  return withAgent(session, { review: freezeReport({ ...review, rows, completed: true }), error: undefined })
}
