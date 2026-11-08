import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import { financeAccount, financeAccounts, ledgerDate } from './ledger-model'
import { updateReceiptDomain } from './receipt-model'
import { movementFilterDefaults, emptyMovementFilter, receiptFilterDefaults, emptyReceiptFilter, filterErrors,
  updateCollections, type MovementFilter, type ReceiptFilter } from './collection-model'

export const movementFilterFields: Record<string, keyof MovementFilter> = {
  select_591: 'accountId', select_592: 'kind', select_593: 'categoryId', input_594: 'tags', input_595: 'from', input_596: 'to',
  checkbox_598: 'missingReceipt', checkbox_599: 'notReconciled', input_3312: 'minimum', input_3313: 'maximum',
  select_3314: 'currency',
}
export const receiptFilterFields: Record<string, keyof ReceiptFilter> = { input_65: 'supplier', input_66: 'from', input_67: 'to',
  select_69: 'type', select_70: 'source', select_71: 'currency', select_72: 'category' }
const kinds: Record<string, string> = { 'All types': '', Expense: 'expense', Income: 'income', Refund: 'refund',
  Transfer: 'transfer', Fee: 'fee', 'Balance adjustment': 'adjustment' }
export const currentMovementFilter = (session: FinanceSession): MovementFilter =>
  session.records.collections.transactions.draft
  ?? session.records.collections.transactions.applied ?? movementFilterDefaults()
export const currentReceiptFilter = (session: FinanceSession): ReceiptFilter =>
  session.records.collections.receipts.draft
  ?? session.records.receipts.filter ?? receiptFilterDefaults()
export const movementFilterValue = (session: FinanceSession, field: keyof MovementFilter,
  filter = currentMovementFilter(session)): string => {
  const value = filter[field]
  if (field === 'accountId') return value ? financeAccount(session, String(value))?.name ?? String(value) : 'All accounts'
  if (field === 'categoryId') return value ? session.records.categories.find(item => item.id === value)?.name ?? String(value) : 'All'
  if (field === 'kind') return Object.keys(kinds).find(key => kinds[key] === value) ?? String(value)
  if (field === 'currency' && !value) return 'All original currencies'
  return String(value)
}
export const editCollectionFilter = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  const collections = session.records.collections
  const field = movementFilterFields[id]
  if (screen === 'transaction_filters' && field) {
    const selected = field === 'accountId' ? value === 'All accounts' ? ''
      : financeAccounts(session).find(item => item.name === value)?.id ?? value
      : field === 'categoryId' ? value === 'All' ? ''
        : session.records.categories.find(item => item.name === value)?.id ?? value
        : field === 'kind' ? kinds[value] ?? value
          : field === 'currency' && value === 'All original currencies' ? ''
            : ['missingReceipt', 'notReconciled'].includes(field) ? value === 'true' : value
    return updateCollections(session, { transactions: { ...collections.transactions,
      draft: { ...currentMovementFilter(session), [field]: selected }, errors: {} } })
  }
  const receiptField = receiptFilterFields[id]
  if (screen === 'receipt_filters' && receiptField) return updateCollections(session, {
    receipts: { ...collections.receipts,
      draft: { ...currentReceiptFilter(session), [receiptField]: value }, errors: {} },
  })
  return undefined
}
export const reduceCollectionFilters = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId } = command, collections = session.records.collections
  const transaction = screen === 'transaction_filters'
  if (nodeId === 'button_600' && transaction) {
    const draft = currentMovementFilter(session), errors = filterErrors(draft, session)
    session = updateCollections(session, { transactions: { ...collections.transactions, draft, errors,
      ...Object.keys(errors).length ? {} : { applied: { ...draft } } } })
    destination = Object.keys(errors).length ? screen : 'transactions_filtered'
  }
  if (nodeId === 'button_73' && screen === 'receipt_filters') {
    const draft = currentReceiptFilter(session), errors: Record<string, string> = {}
    for (const field of ['from', 'to'] as const) if (draft[field] && !ledgerDate(draft[field])) errors[field] = 'date'
    if (draft.from && draft.to && draft.from > draft.to) errors.to = 'range'
    if (!['All', 'Receipt', 'Supplier invoice', 'Credit note'].includes(draft.type)) errors.type = 'option'
    if (!['All', 'Upload', 'Email', 'Scan', 'Manual entry'].includes(draft.source)) errors.source = 'option'
    if (!['All', 'All currencies', 'GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'].includes(draft.currency)) errors.currency = 'option'
    if (!['All', 'Any category', 'Uncategorised', ...session.records.categories.map(item => item.name)]
      .includes(draft.category)) errors.category = 'option'
    session = updateCollections(session, { receipts: { ...collections.receipts, draft, errors } })
    if (!Object.keys(errors).length) session = updateReceiptDomain(session, { filter: { ...draft }, errors: {} })
    destination = Object.keys(errors).length ? screen : 'receipt_filtered'
  }
  if (['button_601', 'button_3323', 'button_2274'].includes(nodeId ?? '')) {
    session = updateCollections(session, { transactions: { query: '', applied: undefined,
      draft: emptyMovementFilter(), errors: {} } })
  }
  if (['button_74', 'button_78'].includes(nodeId ?? '')) {
    session = updateReceiptDomain(session, { filter: undefined, errors: {} })
    session = updateCollections(session, { receipts: { query: '', draft: emptyReceiptFilter(), errors: {} } })
  }
  // Back/Cancel discards this filter draft only, leaving every other editor untouched.
  if (screen === 'transaction_filters' && destination && destination !== screen && nodeId !== 'button_600'
    && nodeId !== 'button_601') session = updateCollections(session, {
    transactions: { ...session.records.collections.transactions,
      draft: session.records.collections.transactions.applied ?? emptyMovementFilter(), errors: {} },
  })
  if (screen === 'receipt_filters' && destination && destination !== screen && nodeId !== 'button_73'
    && nodeId !== 'button_74') session = updateCollections(session, {
    receipts: { ...session.records.collections.receipts,
      draft: session.records.receipts.filter ?? emptyReceiptFilter(), errors: {} },
  })
  return { session, destination }
}
