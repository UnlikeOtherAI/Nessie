import type { FinanceMovement, FinanceSession } from './finance-records'
import type { ReceiptDomain } from './receipt-model'
import { financeAccount, ledgerDate, ledgerMinor } from './ledger-model'
import { movementLocked } from './ledger-transactions'
import { receiptsForMovement } from './receipt-model'

export type CollectionHome = 'transactions' | 'receipts'
export type MovementFilter = {
  accountId: string; kind: string; categoryId: string; tags: string; from: string; to: string
  missingReceipt: boolean; notReconciled: boolean; minimum: string; maximum: string; currency: string
}
export type ReceiptFilter = NonNullable<ReceiptDomain['filter']>
export type BulkTarget = Readonly<{
  id: string; revision: number; fingerprint: string; title: string; date: string; amount: string; category: string
}>
export type BulkReview = {
  home: CollectionHome; targets: readonly BulkTarget[]; categoryId: string; epoch: number
  status: 'review' | 'applied'; updated: string[]; unchanged: { id: string; reason: string }[]
}
export type FinanceCollections = {
  transactions: { query: string; applied?: MovementFilter; draft?: MovementFilter; errors: Record<string, string> }
  receipts: { query: string; draft?: ReceiptFilter; errors: Record<string, string> }
  selected: Record<CollectionHome, string[]>
  bulk?: BulkReview; bulkCategoryId?: string; bulkError?: string
  tagDecision?: { receiptId: string; choice: 'mine' | 'latest'; revision: number }
}
export const initialFinanceCollections = (): FinanceCollections => ({
  transactions: { query: '', errors: {} }, receipts: { query: '', errors: {} },
  selected: { transactions: [], receipts: [] },
})
export const updateCollections = (session: FinanceSession, patch: Partial<FinanceCollections>): FinanceSession => ({
  ...session, records: { ...session.records, collections: { ...session.records.collections, ...patch } },
})
export const movementFilterDefaults = (): MovementFilter => ({ accountId: '', kind: '', categoryId: '', tags: 'November',
  from: '2026-11-01', to: '2026-11-30', missingReceipt: false, notReconciled: false,
  minimum: '120.00', maximum: '120.00', currency: 'GBP' })
export const emptyMovementFilter = (): MovementFilter => ({ ...movementFilterDefaults(), tags: '', from: '', to: '',
  minimum: '', maximum: '', currency: '' })
export const receiptFilterDefaults = (): ReceiptFilter => ({ supplier: 'OfficeLab', from: '2026-11-01', to: '2026-11-30',
  type: 'All', source: 'All', currency: 'All currencies', category: 'Any category' })
export const emptyReceiptFilter = (): ReceiptFilter => ({ ...receiptFilterDefaults(), supplier: '', from: '', to: '' })
export const filterErrors = (filter: MovementFilter, session: FinanceSession): Record<string, string> => {
  const errors: Record<string, string> = {}
  for (const key of ['from', 'to'] as const) if (filter[key] && !ledgerDate(filter[key])) errors[key] = 'date'
  if (filter.from && filter.to && filter.from > filter.to) errors.to = 'range'
  for (const key of ['minimum', 'maximum'] as const) {
    if (filter[key] && (ledgerMinor(filter[key], filter.currency || 'KWD') === undefined || Number(filter[key]) < 0)) {
      errors[key] = 'amount'
    }
  }
  if (filter.minimum && filter.maximum && Number(filter.minimum) > Number(filter.maximum)) errors.maximum = 'range'
  if (filter.accountId && !financeAccount(session, filter.accountId)) errors.accountId = 'option'
  if (filter.categoryId && !session.records.categories.some(category => category.id === filter.categoryId)) errors.categoryId = 'option'
  if (!['', 'GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'].includes(filter.currency)) errors.currency = 'option'
  if (!['', 'expense', 'income', 'refund', 'transfer', 'fee', 'adjustment'].includes(filter.kind)) errors.kind = 'option'
  return errors
}
/** Every predicate reads the committed cash/evidence authorities before pagination. */
export const movementMatchesFilter = (movement: FinanceMovement, session: FinanceSession): boolean => {
  const filter = session.records.collections.transactions.applied
  if (!filter) return true
  const category = session.records.categories.find(item => item.id === filter.categoryId)?.name
  const tags = movement.tags?.split(',').map(value => value.trim().toLocaleLowerCase('en-GB')) ?? []
  const wantedTags = filter.tags.split(',').map(value => value.trim().toLocaleLowerCase('en-GB')).filter(Boolean)
  const linked = receiptsForMovement(session, movement.id).length > 0
  const reconciled = movementLocked(session, movement.id)
  return (!filter.accountId || movement.accountId === filter.accountId)
    && (!filter.kind || movement.kind === filter.kind)
    && (!category || (movement.splits ? movement.splits.some(split => split.category === category)
      : movement.category === category))
    && (!filter.currency || movement.currency === filter.currency)
    && (!filter.from || movement.date >= filter.from) && (!filter.to || movement.date <= filter.to)
    && (!filter.minimum || Math.abs(Number(movement.amount)) >= Number(filter.minimum))
    && (!filter.maximum || Math.abs(Number(movement.amount)) <= Number(filter.maximum))
    && wantedTags.every(tag => tags.includes(tag)) && (!filter.missingReceipt || !linked)
    && (!filter.notReconciled || !reconciled)
}
