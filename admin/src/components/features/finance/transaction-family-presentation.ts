import { appendFinanceContent, mapFinanceScreen, type FinanceSession } from './finance-records'
import { movementFilterValue } from './collection-filters'
import type { MovementFilter } from './collection-model'
import { boundProps, type MockNode, type MockScreen } from './mock-types'

const inlineFacts: Record<string, string> = {
  transaction_calendar: 'paragraph_3666', transactions_calendar_day: 'paragraph_3667',
  transactions_tag_travel: 'paragraph_3558', travel_train: 'paragraph_3504',
  travel_bus: 'paragraph_3506', travel_taxi: 'paragraph_3508',
}
const filterLabels: Partial<Record<keyof MovementFilter, string>> = {
  accountId: 'account', kind: 'type', categoryId: 'category', tags: 'tags', from: 'from', to: 'to',
  minimum: 'minimum', maximum: 'maximum', currency: 'currency',
}
const filterSummary = (id: string, session: FinanceSession): MockNode | null => {
  const applied = session.records.collections.transactions.applied
  if (!applied) return null
  const rows = Object.entries(filterLabels).flatMap(([field, label]) => {
    const key = field as keyof MovementFilter
    return applied[key] === '' ? [] : [{ labelKey: `transactionPresentation.filters.${label}`,
      c0: '', c1: movementFilterValue(session, key, applied) }]
  })
  const flags = ['missingReceipt', 'notReconciled'] as const
  return rows.length || flags.some(key => applied[key]) ? { id, component: 'section', children: [
    ...rows.length ? [{ id: `${id}-facts`, component: 'table',
      presentation: { kind: 'facts' as const, label: 'c0', value: 'c1' },
      props: { columns: [{ key: 'c0', label: '' }, { key: 'c1', label: '' }], rows } }] : [],
    ...flags.filter(key => applied[key]).map(key => ({ id: `${id}-${key}`, component: 'paragraph',
      props: { textKey: `collections.${key === 'missingReceipt' ? 'missing' : 'unreconciled'}` } })),
  ] } : null
}

/** Transaction composition only: domain selectors and commands remain the record authorities. */
export const projectTransactionFamily = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (!inlineFacts[id] && !['transaction_new', 'transaction_edit', 'transaction_location',
    'transactions_filtered', 'transactions_page_2', 'transactions'].includes(id)) return source
  const editorRow = id === 'transaction_new' ? 'row_637' : id === 'transaction_edit' ? 'row_648' : undefined
  let finalActions: MockNode | undefined
  let save: MockNode | undefined
  let screen = mapFinanceScreen(source, node => {
    if (node.pane) return node
    if (inlineFacts[id] === node.id) return { ...node, component: 'paragraph', children: undefined,
      props: { ...node.props, text: node.children?.map(child => boundProps(child, session.state).text ?? '').join('') } }
    if (id === 'transaction_location' && node.id === 'image_666') return null
    if (id === 'transactions_filtered' && node.id === 'paragraph_3315') return filterSummary(node.id, session)
    if (id === 'transactions_filtered' && ['collection-filter-missing', 'collection-filter-unreconciled'].includes(node.id)) return null
    // An authored older-page doorway duplicates the canonical route-backed footer.
    if (id === 'transactions_page_2' && node.id === 'button_2276') return null
    if (id === 'transactions' && node.id === 'row_561') return { ...node, presentation: { kind: 'toolbar' } }
    if (node.id === editorRow) {
      save = node.children?.find(child => child.props?.variant === 'primary')
      finalActions = { ...node, children: node.children?.filter(child => child !== save) }
      return null
    }
    return node
  })
  if (save) screen = { ...screen, content: screen.content.map((node, index) => index ? node
    : { ...node, children: [...node.children ?? [], { ...save!, headerAction: 'save' }] }) }
  return finalActions ? appendFinanceContent(screen, [finalActions]) : screen
}
