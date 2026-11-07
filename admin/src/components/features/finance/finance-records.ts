import type { MockFormState } from './mock-form-state'
import type { MockAction, MockNode, MockScreen, MockState } from './mock-types'
import { initialLedgerRecords, type LedgerRecords } from './ledger-model'

export type ReceiptLine = { description: string; quantity: string; price: string; tax: string }
export type FinanceCategory = {
  id: string; name: string; kind: string; parent: string; archived: boolean
}
export type FinanceMovement = {
  id: string; payee: string; reference: string; date: string; account: string
  amount: string; currency: string; category: string
  accountId?: string; kind?: 'expense' | 'income' | 'refund' | 'transfer' | 'fee' | 'adjustment'
  tags?: string; note?: string; location?: string; evidenceId?: string; transferId?: string; importId?: string
  deleted?: boolean; revision?: number; locked?: boolean
  splits?: { amount: string; category: string }[]
  history?: string[]
}
export type FinanceRate = { from: string; to: string; date: string; rate: string; source: string }
export type FinanceRecords = {
  office: Record<string, string>
  receiptLines: ReceiptLine[]
  categories: FinanceCategory[]
  invoiceNotes: string
  movements: Record<string, FinanceMovement>
  rates: FinanceRate[]
  ledger: LedgerRecords
}
export type FinanceSession = MockFormState & {
  state: MockState; records: FinanceRecords; epoch: number; menuScreen: string
}
export type FinanceTransition = { session: FinanceSession; destination?: string }
export type FinanceCommand = { screen: string; nodeId?: string; actions: MockAction[] }

export const initialFinanceRecords = (): FinanceRecords => ({
  office: { type: 'Receipt', supplier: 'OfficeLab', reference: 'OL-1082', date: '2026-11-02',
    currency: 'GBP — British pound', net: '100.00', tax: '20.00', total: '120.00',
    category: 'Office supplies', tags: 'Studio, November' },
  receiptLines: [], categories: [], invoiceNotes: '', movements: {}, rates: [], ledger: initialLedgerRecords(),
})

export const financeField = (session: FinanceSession, screen: string, id: string, initial = ''): string =>
  session.fields[`${screen}:${id}`] ?? initial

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

export const financeMoney = (value: string | number, currency = 'GBP'): string => {
  const amount = Number(value)
  return Number.isFinite(amount) ? new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount) : String(value)
}
