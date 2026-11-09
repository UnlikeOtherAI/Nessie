import { cashCategoryFieldChange } from './configuration-references'
import { appendFinanceContent, financeButton, financeParagraph, mapFinanceScreen, type FinanceSession } from './finance-records'
import { financeNodeText, financeRecordNodes, replaceFinanceRecords } from './finance-collections'
import { projectFinanceRecords } from './finance-record-presentation'
import type { MockScreen } from './mock-types'
import { settingsFieldChange } from './settings-runtime'
import { getReceipt } from './receipt-model'
import { receiptMatchesFilter } from './receipt-collections'
import { editCollectionFilter } from './collection-filters'
import { editCollectionBulk } from './collection-bulk'
import { updateCollections, type CollectionHome } from './collection-model'
import { collectionRowSelection } from './collection-presentation'
import { financeMovement } from './ledger-model'
import { agentFieldChange } from './agent-model'

const pageSizes: Record<string, number> = { receipts: 5, transactions: 8, invoices: 3, suppliers: 3, schedules: 3 }
const variants: Record<string, string[]> = {
  receipts: ['receipts', 'receipts_page_2', 'receipt_filtered'],
  transactions: ['transactions', 'transactions_page_2', 'transactions_filtered', 'transactions_no_matches'],
  invoices: ['invoices', 'invoices_page_2', 'invoices_no_matches'],
  suppliers: ['suppliers', 'suppliers_page_2', 'suppliers_no_matches'],
  schedules: ['schedules', 'schedules_page_2', 'schedules_no_matches'],
}
export const financeListHome = (screen: string): string | undefined => Object.keys(variants)
  .find(home => variants[home]!.includes(screen))
export const financeSearchFields: Record<string, string> = { input_2: 'receipts', input_559: 'transactions',
  input_2272: 'transactions', input_906: 'invoices', input_1073: 'suppliers', input_2288: 'suppliers', input_2296: 'schedules' }
export const setFinanceSearch = (session: FinanceSession, screen: string,
  id: string, value: string): FinanceSession => {
  const settings = cashCategoryFieldChange(session, screen, id, value)
    ?? editCollectionFilter(session, screen, id, value) ?? editCollectionBulk(session, screen, id, value)
    ?? agentFieldChange(session, screen, id, value) ?? settingsFieldChange(session, screen, id, value)
  if (settings) return settings
  const home = financeSearchFields[id]
  if (home === 'transactions' || home === 'receipts') return updateCollections(session, {
    [home]: { ...session.records.collections[home], query: value },
  })
  return !home ? { ...session, fields: { ...session.fields, [`${screen}:${id}`]: value } }
    : { ...session, state: { ...session.state, [`finance_search_${home}`]: value } }
}
export type FinancePagination = { home: string; page: number; pageSize: number; pageCount: number; total: number }
type Labels = { empty: string; clear: string; count: (count: number) => string }

export const presentFinanceList = (screen: MockScreen, id: string, session: FinanceSession,
  screens: Record<string, MockScreen>, labels: Labels, requestedPage?: number,
  requestedSize?: number): { screen: MockScreen; pagination?: FinancePagination } => {
  const home = financeListHome(id)
  if (!home) return { screen }
  const queryValue = home === 'transactions' || home === 'receipts' ? session.records.collections[home].query
    : String(session.state[`finance_search_${home}`] ?? '')
  const query = queryValue.trim().toLocaleLowerCase('en-GB')
  const prefix = screen.id.startsWith('m_') ? 'm_' : ''
  const combined = [home, `${home}_page_2`].flatMap(sourceId => {
    const source = sourceId === id ? screen : screens[`${prefix}${sourceId}`]
    if (!source) return []
    const projected = sourceId === id ? source : projectFinanceRecords(source, sourceId, session)
    return financeRecordNodes(projected, session.state)
  })
  const seen = new Set<string>()
  const matches = combined.filter(node => {
    if (home === 'receipts' && session.records.receipts.filter) {
      const receipt = getReceipt(session, node.id.slice('receipt-open:'.length))
      if (!receipt || !receiptMatchesFilter(receipt, session)) return false
    }
    const route = node.interaction?.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    const text = financeNodeText(node, session.state)
    const identity = node.id.startsWith('movement-') || node.id.startsWith('business-supplier-')
      || node.id.startsWith('receipt-open:')
      ? node.id : `${route}:${text.split(' · ')[0]}`
    if (seen.has(identity)) return false
    seen.add(identity)
    const movement = home === 'transactions' && node.id.startsWith('movement-')
      ? financeMovement(session, node.id.slice('movement-'.length)) : undefined
    const receipt = home === 'receipts' && node.id.startsWith('receipt-open:')
      ? getReceipt(session, node.id.slice('receipt-open:'.length)) : undefined
    const searchable = movement ? [movement.payee, movement.reference, movement.note, movement.tags,
      movement.account, movement.category, ...movement.splits?.map(split => split.category) ?? []].join(' ')
      : receipt ? [receipt.values.supplier, receipt.values.reference, receipt.values.tags,
        receipt.values.category, receipt.status, receipt.values.type].join(' ') : text
    return searchable.toLocaleLowerCase('en-GB').includes(query)
  })
  const pageSize = requestedSize ?? pageSizes[home]!
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize))
  const page = Math.min(requestedPage ?? (id.endsWith('_page_2') ? 1 : 0), pageCount - 1)
  const rows = matches.slice(page * pageSize, (page + 1) * pageSize)
  let result = replaceFinanceRecords(screen, rows)
  if (rows.length && !financeRecordNodes(result, session.state).length) result = appendFinanceContent(result, [{
    id: 'finance-search-results', component: 'section', layout: { separators: 'between' }, children: rows,
  }])
  if (home === 'transactions' || home === 'receipts') result = collectionRowSelection(result, home as CollectionHome, session)
  result = mapFinanceScreen(result, node => {
    if (node.component === 'input' && (node.props?.inputType === 'search' || financeSearchFields[node.id] === home)) return {
      ...node, props: { ...node.props, value: queryValue },
    }
    if (node.component === 'row' && node.children?.some(child => child.component === 'button'
      && ['Previous', 'Next'].includes(String(child.props?.label)))) return null
    // Numeric source range labels are replaced by the shared footer.
    if (['text', 'paragraph'].includes(node.component) && /^\d+[–-]\d+ of \d+/.test(String(node.props?.text))) return null
    return node
  })
  const clear = { ...financeButton('finance-clear-search', labels.clear, home), interaction: [
    ...home === 'transactions' || home === 'receipts' ? []
      : [{ type: 'set_state' as const, stateKey: `finance_search_${home}`, value: '' }],
    { type: 'navigation' as const, targetRoute: home },
  ] }
  if (!matches.length) result = appendFinanceContent(result, [{ id: 'finance-search-empty', component: 'empty_state',
    props: { text: labels.empty }, children: query ? [clear] : [] }])
  if ((home === 'transactions' || home === 'receipts')
    && ['transactions_filtered', 'transactions_no_matches', 'receipt_filtered'].includes(id)
    && session.records.collections.selected[home].length) result = appendFinanceContent(result, [{
    ...financeButton('collection-edit-selected', '', home === 'transactions' ? 'transaction_bulk' : 'receipt_bulk'),
    props: { labelKey: 'collections.editSelected', variant: 'secondary' },
  }])
  if (query && matches.length) result = appendFinanceContent(result,
    [financeParagraph('finance-search-count', labels.count(matches.length)), clear])
  return { screen: result, pagination: { home, page, pageSize, pageCount, total: matches.length } }
}
