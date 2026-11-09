import type { FinanceSession } from './finance-records'
import { getReceipt, putReceipt } from './receipt-model'

/** One committed category write for human bulk review and authored agent approval. Ready is independent. */
export const commitReceiptCategory = (session: FinanceSession, id: string, category: string,
  revision?: number): { session: FinanceSession; outcome: 'applied' | 'unchanged' | 'conflict' | 'retired' | 'draft' } => {
  const receipt = getReceipt(session, id)
  if (!receipt || receipt.status === 'Deleted' || receipt.status === 'Duplicate') return { session, outcome: 'retired' }
  if (revision !== undefined && revision !== receipt.revision) return { session, outcome: 'conflict' }
  if (session.records.receipts.drafts[id]) return { session, outcome: 'draft' }
  if (!session.records.categories.some(item => !item.archived && item.name === category)) return { session, outcome: 'conflict' }
  if (receipt.values.category === category) return { session, outcome: 'unchanged' }
  return { outcome: 'applied', session: putReceipt(session, { ...receipt,
    values: { ...receipt.values, category }, revision: receipt.revision + 1,
    history: [{ title: 'Category saved', text: `${receipt.values.category} → ${category}` }, ...receipt.history] }) }
}
