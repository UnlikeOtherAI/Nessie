import { invoiceForScreen } from './invoice-identity'
import { buildFinanceAnalysis, defaultAnalysis, initialReportRecords, type ReportRecords } from './analysis-model'
import type { MockFormState } from './mock-form-state'
import type { MockAction, MockNode, MockScreen, MockState } from './mock-types'
import { initialFinanceCategories, initialFinanceSettings, type FinanceSettings } from './settings-model'
import { initialReceiptDomain, type ReceiptDomain } from './receipt-model'
import { initialBusinessRecords, businessSeedMovements, type BusinessRecords } from './business-model'
import { initialLedgerRecords, seededFinanceMovements, type LedgerRecords } from './ledger-model'
import { initialFinanceCollections, type FinanceCollections } from './collection-model'
import { initialHomeRecords, type HomeRecords } from './home-model'
import { initialAgentRecords, type AgentRecords } from './agent-model'

export type FinanceCategory = {
  id: string; name: string; kind: string; parent: string; archived: boolean; replacementId?: string
}
export type FinanceMovement = {
  id: string; payee: string; reference: string; date: string; account: string
  amount: string; currency: string; category: string
  accountId?: string; categoryId?: string; kind?: 'expense' | 'income' | 'refund' | 'transfer' | 'fee' | 'adjustment'
  tags?: string; note?: string; location?: string; evidenceId?: string; transferId?: string; importId?: string
  correctionOf?: string
  deleted?: boolean; revision?: number; locked?: boolean
  splits?: { amount: string; category: string }[]
  history?: string[]
}
export type FinanceRate = { from: string; to: string; date: string; rate: string; source: string }
export type FinanceRecords = {
  home: HomeRecords
  agents: AgentRecords
  reports: ReportRecords
  collections: FinanceCollections
  receipts: ReceiptDomain
  categories: FinanceCategory[]
  movements: Record<string, FinanceMovement>
  rates: FinanceRate[]
  settings: FinanceSettings
  business: BusinessRecords
  ledger: LedgerRecords
}
export type FinanceSession = MockFormState & {
  state: MockState; records: FinanceRecords; epoch: number; menuScreen: string
}
export type FinanceTransition = { session: FinanceSession; destination?: string }
export type FinanceCommand = { screen: string; nodeId?: string; actions: MockAction[]; businessListRoute?: string }

export const initialFinanceRecords = (): FinanceRecords => {
  const records: FinanceRecords = {
  home: initialHomeRecords(),
  agents: initialAgentRecords(),
  reports: initialReportRecords(), receipts: initialReceiptDomain(), categories: initialFinanceCategories(),
  collections: initialFinanceCollections(),
  movements: Object.fromEntries(Object.entries(businessSeedMovements())
    .map(([id, row]) => [id, structuredClone(seededFinanceMovements.find(seed => seed.id === id) ?? row)])), rates: [],
  settings: initialFinanceSettings(),
  business: initialBusinessRecords(),
  ledger: initialLedgerRecords(),
  }
  records.reports.analyses.travel = buildFinanceAnalysis({ records, fields: {}, savedFields: {}, state: {},
    epoch: 0, menuScreen: 'overview' }, defaultAnalysis(), 'travel')
  return records
}

export const financeField = (session: FinanceSession, screen: string, id: string, initial = ''): string =>
  session.fields[`${session.records.business.selectedInvoiceId && invoiceForScreen(screen)
    ? session.records.business.selectedInvoiceId + ':' : ''}${screen}:${id}`] ?? initial

export const mapFinanceNodes = (nodes: MockNode[], change: (node: MockNode) => MockNode | null): MockNode[] =>
  nodes.flatMap(node => {
    const next = change(node)
    return next ? [{ ...next, ...(next.children ? { children: mapFinanceNodes(next.children, change) } : {}) }] : []
  })

export const mapFinanceScreen = (screen: MockScreen, change: (node: MockNode) => MockNode | null): MockScreen => ({
  ...screen, content: mapFinanceNodes(screen.content, change), context: mapFinanceNodes(screen.context, change),
})

export const financeParagraph = (id: string, text: string): MockNode => ({ id, component: 'paragraph', props: { text } })
export const financeButton = (id: string, label: string, route: string): MockNode => ({
  id, component: 'button', props: { label, variant: 'secondary' }, interaction: [{ type: 'navigation', targetRoute: route }],
})

export const financeRecordRow = (id: string, title: string, summary: string, value: string,
  route: string, movement?: string): MockNode => ({
  id, component: 'section', layout: { type: 'row', gap: 12 },
  presentation: { kind: 'record', numericValue: true },
  interaction: [...movement ? [{ type: 'set_state' as const, stateKey: 'finance_movement', value: movement }] : [],
    { type: 'navigation', targetRoute: route }],
  children: [{ id: `${id}-label`, component: 'stack', children: [
    { id: `${id}-title`, component: 'text', props: { text: title } },
    { id: `${id}-summary`, component: 'text', props: { text: summary, variant: 'meta' } },
  ] }, { id: `${id}-value`, component: 'text', props: { text: value } },
  { id: `${id}-open`, component: 'icon', props: { name: 'chevron-right' } }],
})

export const prependFinanceRows = (screen: MockScreen, rows: MockNode[]): MockScreen => {
  let inserted = false
  const next = mapFinanceScreen(screen, node => {
    if (!inserted && node.component === 'section' && node.children?.length
      && node.children.every(child => child.component === 'section' && child.interaction?.length)) {
      inserted = true
      return { ...node, children: [...rows, ...node.children] }
    }
    return node
  })
  return inserted ? next : appendFinanceContent(next, rows)
}

/** Append content ahead of the removed template help pane, on both authored layouts. */
export const appendFinanceContent = (screen: MockScreen, additions: MockNode[]): MockScreen => {
  const split = screen.content.find(node => node.component === 'split')
  if (!split) return { ...screen, content: [...screen.content, ...additions] }
  return { ...screen, content: screen.content.map(node => node !== split ? node : {
    ...node, children: node.children?.map((child, index) => index ? child
      : { ...child, children: [...child.children ?? [], ...additions] }),
  }) }
}

/** Replace one task's financial body while retaining the shared header, context and Help input. */
export const replaceFinanceBody = (screen: MockScreen, body: MockNode[]): MockScreen => {
  const split = screen.content.find(node => node.component === 'split')
  const headerSize = screen.content[0]?.component === 'row' ? screen.content[1]?.component === 'divider' ? 2 : 1 : 0
  return { ...screen, content: [...screen.content.slice(0, headerSize), ...(split ? [{ ...split,
    children: split.children?.map((child, index) => index ? child : { ...child, children: body }),
  }] : body)] }
}

export const financeMoney = (value: string | number, currency = 'GBP'): string => {
  const amount = Number(value)
  return Number.isFinite(amount) ? new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount) : String(value)
}
