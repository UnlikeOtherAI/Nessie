import { appendFinanceContent, mapFinanceScreen, type FinanceSession } from './finance-records'
import { currentMovementFilter, currentReceiptFilter, movementFilterFields, movementFilterValue,
  receiptFilterFields } from './collection-filters'
import { bulkRefusal, bulkTarget, collectionSelectionPrefix } from './collection-bulk'
import { financeAccounts, financeMovements } from './ledger-model'
import type { CollectionHome } from './collection-model'
import type { MockNode, MockScreen } from './mock-types'
import { isFinanceRecord } from './finance-collections'

const text = (id: string, key: string, values?: Record<string, unknown>): MockNode => ({ id, component: 'paragraph',
  props: { textKey: `collections.${key}`, textValues: values } })
export const selectionField = (session: FinanceSession, home: CollectionHome, id: string, title: string): MockNode => ({
  id: `${collectionSelectionPrefix}${home}:${id}`, component: 'checkbox', props: {
    labelKey: 'collections.selectRecord', labelSuffix: ` ${title}`,
    checked: session.records.collections.selected[home].includes(id),
  },
})
export const collectionRowSelection = (screen: MockScreen, home: CollectionHome, session: FinanceSession): MockScreen =>
  mapFinanceScreen(screen, node => {
    const id = node.id.startsWith('movement-') ? node.id.slice('movement-'.length)
      : node.id.startsWith('receipt-open:') ? node.id.slice('receipt-open:'.length) : undefined
    const target = id && bulkTarget(session, home, id)
    return target && isFinanceRecord(node) ? { ...node,
      children: [...node.children ?? [], selectionField(session, home, target.id, target.title)] } : node
  })
export const collectionFieldValues = (session: FinanceSession, screen: string): Record<string, string> => {
  const collections = session.records.collections
  if (screen === 'transaction_filters') return Object.fromEntries(Object.entries(movementFilterFields)
    .map(([id, field]) => [id, movementFilterValue(session, field)]))
  if (screen === 'receipt_filters') return Object.fromEntries(Object.entries(receiptFilterFields)
    .map(([id, field]) => [id, currentReceiptFilter(session)[field]]))
  const category = collections.bulkCategoryId
    ? session.records.categories.find(item => item.id === collections.bulkCategoryId && !item.archived)
    : session.records.categories.find(item => !item.archived && item.kind === 'Expense')
  return ['transaction_bulk', 'bulk_category'].includes(screen)
    ? { select_1937: category?.name ?? '—', select_551: category?.name ?? '—' } : {}
}
export const projectCollectionControls = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const collections = session.records.collections
  const home: CollectionHome = id.startsWith('transaction') ? 'transactions' : 'receipts'
  const pending = collections.bulk?.home === home ? collections.bulk : undefined
  const selection = collections.selected[home]
  const category = session.records.categories.find(item => item.id === pending?.categoryId)
  const bulkPage = ['transaction_bulk', 'transaction_bulk_confirm', 'transaction_bulk_done', 'receipt_bulk',
    'bulk_category', 'bulk_result'].includes(id)
  let actionRow: MockNode | undefined
  let screen = mapFinanceScreen(source, node => {
    if (node.pane) return node
    const field = id === 'transaction_filters' ? movementFilterFields[node.id] : undefined
    if (field) {
      const error = collections.transactions.errors[field]
      const options = field === 'accountId' ? ['All accounts', ...financeAccounts(session).map(item => item.name)]
        : field === 'categoryId' ? ['All', ...session.records.categories.map(item => item.name)] : undefined
      return { ...node, props: { ...node.props, ...options ? { options } : {},
        value: movementFilterValue(session, field),
        ...node.component === 'checkbox' ? { checked: Boolean(currentMovementFilter(session)[field]) } : {},
        errorKey: error ? `collections.${error}` : undefined } }
    }
    const receiptField = id === 'receipt_filters' ? receiptFilterFields[node.id] : undefined
    if (receiptField) return { ...node, props: { ...node.props, value: currentReceiptFilter(session)[receiptField],
      ...receiptField === 'category' ? {
        options: ['Any category', 'Uncategorised', ...session.records.categories.map(item => item.name)],
      } : receiptField === 'currency' ? { options: ['All currencies', 'GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'] } : {},
      errorKey: collections.receipts.errors[receiptField]
        ? `collections.${collections.receipts.errors[receiptField]}` : undefined } }
    if (['select_1936', 'paragraph_1938'].includes(node.id)) return null
    if (['select_1937', 'select_551'].includes(node.id)) return { ...node, props: { ...node.props,
      options: [...collectionFieldValues(session, id)[node.id] === '—' ? ['—'] : [],
        ...session.records.categories.filter(item => !item.archived && item.kind === 'Expense').map(item => item.name)],
      value: collectionFieldValues(session, id)[node.id],
      errorKey: collections.bulkError === 'category' ? 'collections.category' : undefined } }
    if (id === 'transactions_filtered' && node.component === 'heading') return { ...node,
      props: { ...node.props, textKey: 'collections.transactions' } }
    if (node.id === 'paragraph_3315') return collections.transactions.applied ? text(node.id, 'filterSummary', {
      criteria: Object.entries(collections.transactions.applied).filter(([key, value]) => value !== '' && value !== false
        && !['missingReceipt', 'notReconciled'].includes(key))
        .map(([key, value]) => ['accountId', 'categoryId', 'kind'].includes(key)
          ? movementFilterValue(session, key as keyof ReturnType<typeof currentMovementFilter>,
            collections.transactions.applied) : String(value)).join(' · '),
    }) : null
    if (id === 'transactions_no_matches' && ['heading', 'paragraph'].includes(node.component)) {
      if (node.id === 'paragraph_2273') return null
      if (node.component === 'heading') return { ...node, props: { ...node.props, textKey: 'collections.transactions' } }
    }
    if (!bulkPage) return node
    if (['checkbox_543', 'checkbox_544', 'checkbox_545'].includes(node.id)) return null
    if (['paragraph_1935', 'paragraph_1942', 'paragraph_550', 'paragraph_542'].includes(node.id)) return text(node.id,
      pending && ['transaction_bulk_confirm', 'bulk_category'].includes(id) ? 'review' : 'selected',
      { count: pending && ['transaction_bulk_confirm', 'bulk_category'].includes(id) ? pending.targets.length : selection.length,
        category: category?.name ?? '' })
    if (['table_3259', 'table_3260'].includes(node.id)) return { ...node, props: { ...node.props,
      rows: (id === 'transaction_bulk_confirm' ? pending?.targets ?? []
        : selection.flatMap(recordId => bulkTarget(session, home, recordId) ?? []))
        .map(target => ({ c0: target.title, c1: target.date, c2: target.amount, c3: target.category })) } }
    if (node.id === 'button_1943') return { ...node, props: { ...node.props, labelKey: 'collections.apply', label: '' } }
    if (['transaction_bulk_done', 'bulk_result'].includes(id) && node.component === 'heading') return { ...node,
      props: { ...node.props, textKey: 'collections.resultTitle' } }
    if (['paragraph_3261', 'alert_1946', 'alert_555'].includes(node.id)) return node.id === 'paragraph_3261' ? null
      : { ...text(node.id, 'result', { updated: pending?.updated.length ?? 0, unchanged: pending?.unchanged.length ?? 0 }),
        component: 'alert', props: { ...text(node.id, 'result', {
          updated: pending?.updated.length ?? 0, unchanged: pending?.unchanged.length ?? 0,
        }).props, variant: pending?.unchanged.length ? 'warning' : 'success' } }
    if (node.id === 'button_1947' && !pending?.unchanged.length) return null
    if (node.id === 'button_546') return { ...node, props: { ...node.props, labelKey: 'collections.askSelected', label: '' } }
    return node
  })
  // Move the fully projected row, preserving its child labels, callbacks and future adapters.
  const actionRows: Record<string, string> = { transaction_filters: 'row_602', transaction_bulk: 'row_1941',
    receipt_bulk: 'row_549', transaction_bulk_confirm: 'row_1945', bulk_category: 'row_554' }
  screen = mapFinanceScreen(screen, node => {
    if (node.id !== actionRows[id]) return node
    actionRow = node
    return null
  })
  if (id === 'transaction_filters' && actionRow) screen = appendFinanceContent(screen, [actionRow])
  if (id === 'transactions_filtered') {
    const filter = collections.transactions.applied
    const keys = new Set<string>()
    if (filter?.missingReceipt) keys.add('missing')
    if (filter?.notReconciled) keys.add('unreconciled')
    screen = appendFinanceContent(screen, [...keys].map(key => text(`collection-filter-${key}`, key)))
  }
  if (['transaction_bulk', 'receipt_bulk'].includes(id)) {
    const ids = home === 'transactions' ? financeMovements(session).filter(item => !item.transferId).map(item => item.id)
      : Object.values(session.records.receipts.byId).filter(item => item.status !== 'Deleted'
        && (item.id !== 'office-email' || session.records.receipts.duplicate.kind !== 'pending')).map(item => item.id)
    screen = appendFinanceContent(screen, ids.flatMap(recordId => {
      const target = bulkTarget(session, home, recordId)
      return target ? [selectionField(session, home, recordId, `${target.title} · ${target.amount}`)] : []
    }))
  }
  if (bulkPage && collections.bulkError) screen = appendFinanceContent(screen, [{ id: 'collection-bulk-error',
    component: 'alert', props: { variant: 'error', textKey: `collections.${collections.bulkError}` } }])
  if (pending && ['transaction_bulk_confirm', 'bulk_category'].includes(id)) screen = appendFinanceContent(screen,
    pending.targets.map(target => text(`collection-target:${target.id}`,
      `target.${bulkRefusal(session, pending.home, target, category?.name) ?? 'eligible'}`, { name: target.title })))
  if (pending?.status === 'applied' && ['transaction_bulk_done', 'bulk_result'].includes(id)) {
    screen = appendFinanceContent(screen, pending.targets.map(target => text(`collection-result:${target.id}`,
      `target.${pending.unchanged.find(item => item.id === target.id)?.reason ?? 'updated'}`, { name: target.title })))
  }
  if (actionRow && bulkPage) {
    screen = appendFinanceContent(screen, [actionRow])
  }
  return screen
}
