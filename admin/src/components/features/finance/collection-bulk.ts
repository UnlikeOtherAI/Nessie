import { financeMoney, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { financeAccount, financeMovement, commitLedgerMovement } from './ledger-model'
import { movementLocked } from './ledger-transactions'
import { movementAllocationBalance } from './business-model'
import { getReceipt, receiptsForMovement, updateReceiptDomain, receiptMoney } from './receipt-model'
import { commitReceiptCategory } from './receipt-category'
import { updateCollections, type BulkTarget, type CollectionHome } from './collection-model'

export const collectionSelectionPrefix = 'collection-select:'
export const bulkTarget = (session: FinanceSession, home: CollectionHome, id: string): BulkTarget | undefined => {
  if (home === 'transactions') {
    const record = financeMovement(session, id)
    return record && { id, revision: record.revision ?? 0, fingerprint: JSON.stringify(record),
      title: [record.payee, record.reference].filter(Boolean).join(' · '), date: record.date,
      amount: financeMoney(record.amount, record.currency), category: record.category }
  }
  const record = getReceipt(session, id)
  return record && record.status !== 'Deleted' ? { id, revision: record.revision,
    fingerprint: JSON.stringify({ values: record.values, status: record.status, movementId: record.movementId,
      revision: record.revision, lines: record.lines, sourceId: record.sourceId }),
    title: [record.values.supplier, record.values.reference,
      record.sources.find(source => source.id === record.sourceId)?.filename].filter(Boolean).join(' · '),
    date: record.values.date,
    amount: receiptMoney(record.values.total, record.values.currency),
    category: record.values.category } : undefined
}
export const bulkRefusal = (session: FinanceSession, home: CollectionHome, target: BulkTarget,
  category?: string): string | undefined => {
  const current = bulkTarget(session, home, target.id)
  if (!current) return 'deleted'
  if (current.fingerprint !== target.fingerprint) return 'changed'
  const receipt = home === 'receipts' ? getReceipt(session, target.id) : undefined
  const movement = home === 'transactions' ? financeMovement(session, target.id)
    : receipt?.movementId ? financeMovement(session, receipt.movementId) : undefined
  if (movement && movementLocked(session, movement.id)) return 'locked'
  if (movement && movementAllocationBalance(session, movement.id).allocated > 0) return 'allocated'
  if (movement && ['income', 'transfer', 'adjustment'].includes(movement.kind ?? '')) return 'kind'
  if (movement?.accountId && financeAccount(session, movement.accountId)?.archived) return 'archived'
  if (movement?.splits?.length) return 'split'
  const conflict = receipt && session.records.receipts.conflicts[receipt.id]
  if (conflict && conflict.status !== 'resolved') return 'conflict'
  if (movement && receiptsForMovement(session, movement.id).some(item => {
    const decision = session.records.receipts.conflicts[item.id]
    return decision && decision.status !== 'resolved'
  })) return 'conflict'
  if (category === target.category) return 'same'
  return undefined
}
export const editCollectionBulk = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  const collections = session.records.collections
  if (id.startsWith(collectionSelectionPrefix)) {
    const [home, ...parts] = id.slice(collectionSelectionPrefix.length).split(':')
    const recordId = parts.join(':')
    if (home !== 'transactions' && home !== 'receipts') return session
    if (!bulkTarget(session, home, recordId)) return session
    const selected = new Set(collections.selected[home])
    if (value === 'true') selected.add(recordId)
    else selected.delete(recordId)
    return updateCollections(session, { selected: { ...collections.selected, [home]: [...selected] },
      bulk: undefined, bulkError: undefined })
  }
  if (['transaction_bulk', 'bulk_category'].includes(screen) && ['select_1937', 'select_551'].includes(id)) {
    const category = session.records.categories.find(item => item.name === value)
    const categoryId = category?.id ?? value
    return updateCollections(session, { bulkCategoryId: categoryId, bulkError: undefined,
      bulk: screen === 'bulk_category' && collections.bulk?.status === 'review'
        ? { ...collections.bulk, categoryId } : undefined })
  }
  return undefined
}
const editor = (home: CollectionHome) => home === 'transactions' ? 'transaction_bulk' : 'bulk_category'
const cleared = (session: FinanceSession, home: CollectionHome): FinanceSession => updateCollections(session, {
  selected: { ...session.records.collections.selected, [home]: [] }, bulk: undefined, bulkError: undefined,
  bulkCategoryId: undefined,
})
const review = (session: FinanceSession, home: CollectionHome): FinanceSession => {
  const collections = session.records.collections
  const targets = collections.selected[home].flatMap(id => bulkTarget(session, home, id) ?? [])
  const categoryId = collections.bulkCategoryId
    ?? session.records.categories.find(item => !item.archived && item.kind === 'Expense')?.id
  const category = session.records.categories.find(item => item.id === categoryId && !item.archived && item.kind === 'Expense')
  if (!targets.length || !category) return updateCollections(session, { bulk: undefined,
    bulkError: !targets.length ? 'selection' : 'category' })
  return updateCollections(session, { bulkError: undefined, bulk: {
    home, targets, categoryId: category.id, epoch: session.epoch,
    status: 'review', updated: [], unchanged: [] } })
}
export const reduceCollectionBulk = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId = '' } = command
  const home: CollectionHome = screen.startsWith('transaction') ? 'transactions' : 'receipts'
  if (nodeId === 'button_1940' || nodeId === 'button_548' || nodeId === 'collection-clear-selection') {
    session = cleared(session, home)
  }
  if ((screen === 'transaction_bulk_confirm' && destination !== screen && nodeId !== 'button_1943')
    || screen === 'transaction_bulk' && destination === 'transactions'
    || screen === 'bulk_category' && destination && destination !== screen && nodeId !== 'button_552') {
    session = cleared(session, home)
  }
  if (nodeId === 'button_1939' && screen === 'transaction_bulk'
    || nodeId === 'button_547' && screen === 'receipt_bulk') {
    session = review(session, home)
    destination = session.records.collections.bulk ? home === 'transactions' ? 'transaction_bulk_confirm' : 'bulk_category'
      : home === 'transactions' ? 'transaction_bulk' : 'receipt_bulk'
  }
  if (nodeId === 'button_552' && screen === 'bulk_category') {
    // The receipt category task is itself the review; changing its category takes a fresh snapshot.
    if (!session.records.collections.bulk) session = review(session, 'receipts')
  }
  if (nodeId === 'button_1943' && screen === 'transaction_bulk_confirm'
    || nodeId === 'button_552' && screen === 'bulk_category') {
    const pending = session.records.collections.bulk
    if (!pending || pending.home !== home || pending.epoch !== session.epoch) return {
      session, destination: editor(home),
    }
    if (pending.status === 'applied') return { session,
      destination: home === 'transactions' ? 'transaction_bulk_done' : 'bulk_result' }
    const category = session.records.categories.find(item => item.id === pending.categoryId && !item.archived && item.kind === 'Expense')
    if (!category) return { destination: editor(home),
      session: updateCollections(session, { bulk: undefined, bulkError: 'category' }) }
    const updated: string[] = [], unchanged: { id: string; reason: string }[] = []
    for (const target of pending.targets) {
      const reason = bulkRefusal(session, home, target, category.name)
      if (reason) { unchanged.push({ id: target.id, reason }); continue }
      if (home === 'transactions') {
        const record = financeMovement(session, target.id)!
        if (record.category !== category.name) session = commitLedgerMovement(session, {
          ...record, category: category.name,
          history: [`${record.category} → ${category.name}`, ...record.history ?? []] })
      } else {
        const result = commitReceiptCategory(session, target.id, category.name, target.revision)
        session = result.session
        if (!['applied', 'unchanged'].includes(result.outcome)) {
          unchanged.push({ id: target.id, reason: result.outcome === 'retired' ? 'deleted' : 'changed' })
          continue
        }
      }
      updated.push(target.id)
    }
    session = updateCollections(session, { bulk: { ...pending, status: 'applied', updated, unchanged },
      selected: { ...session.records.collections.selected, [home]: [] } })
    if (home === 'receipts') session = updateReceiptDomain(session, { bulkResult: {
      updated, unchanged: unchanged.map(item => item.id), category: category.name,
    } })
    destination = home === 'transactions' ? 'transaction_bulk_done' : 'bulk_result'
  }
  if (nodeId === 'button_1947') {
    const id = session.records.collections.bulk?.unchanged[0]?.id
    if (id) session = { ...session, state: { ...session.state, finance_movement: id },
      records: { ...session.records, ledger: { ...session.records.ledger, selectedMovementId: id } } }
  }
  if (nodeId === 'button_546') {
    const targets = session.records.collections.selected.receipts.flatMap(id => bulkTarget(session, 'receipts', id) ?? [])
    if (!targets.length) return { session: updateCollections(session, { bulkError: 'selection' }), destination: 'receipt_bulk' }
    session = { ...session, state: { ...session.state, finance_context: targets.map(item => item.title).join('; '),
      finance_task: `Review the ${targets.length} selected receipts.` } }
  }
  return { session, destination }
}
