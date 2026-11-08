import type { FinanceSession } from './finance-records'
import type { ReceiptRecord } from './receipt-model'

export const selectedReceiptIds = (session: FinanceSession): string[] =>
  session.records.collections.selected.receipts.filter(id => {
    const receipt = session.records.receipts.byId[id]
    return receipt && receipt.status !== 'Deleted'
  })
export const receiptMatchesFilter = (receipt: ReceiptRecord, session: FinanceSession): boolean => {
  const filter = session.records.receipts.filter
  if (!filter) return true
  const values = receipt.values
  const all = (value: string) => !value || ['All', 'Any', 'All types', 'All sources', 'All currencies',
    'All categories', 'Any category'].includes(value)
  const origin = receipt.sources.find(item => item.id === receipt.sourceId)?.origin
  const source = origin === 'capture' ? 'Scan' : origin === 'email' ? 'Email'
    : origin === 'picked' || origin === 'upload' ? 'Upload'
      : receipt.reviewMethod === 'manual' && !receipt.sources.length ? 'Manual entry' : undefined
  return (!filter.supplier || values.supplier.toLocaleLowerCase('en-GB').includes(filter.supplier.toLocaleLowerCase('en-GB')))
    && (!filter.from || values.date >= filter.from) && (!filter.to || values.date <= filter.to)
    && (all(filter.type) || values.type === filter.type)
    && (all(filter.currency) || values.currency.startsWith(filter.currency))
    && (all(filter.category) || values.category === filter.category) && (all(filter.source) || source === filter.source)
}
