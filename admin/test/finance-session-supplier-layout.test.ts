import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { presentFinanceList } from '../src/components/features/finance/finance-search'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const screens = financeInventory(JSON.parse(readFileSync(new URL(
  '../src/components/features/finance/data/desktop.json', import.meta.url), 'utf8')) as Record<string, MockScreen>)
const initial = (): FinanceSession => ({ records: initialFinanceRecords(), state: {}, fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const view = (id: string, session = initial()) =>
  nodes(projectFinanceRecords(screens[id]!, id, session, screens).content)

test('supplier profiles and both merge steps declare facts without changing canonical records', () => {
  const session = initial(), original = structuredClone(session)
  for (const id of ['supplier', 'supplier_cafe', 'supplier_eurotrain', 'supplier_power', 'supplier_merge', 'supplier_merge_confirm']) {
    const facts = view(id, session).find(node => ['business-supplier-profile', 'supplier-merge-owners'].includes(node.id))!
    assert.deepEqual(facts.presentation, { kind: 'facts', label: 'c0', value: 'c1' }, id)
    assert.equal(facts.props?.presentation, undefined)
    assert.ok((facts.props?.rows as Record<string, string>[]).length >= 6)
  }
  assert.deepEqual(session, original)
})

test('rejected supplier saves describe the field to repair and editing clears that association', () => {
  const session = initial()
  session.records.business.error = 'supplier'
  let fields = view('supplier_new', session)
  assert.equal(fields.find(node => node.id === 'input_1106')?.props?.errorKey, 'supplierLayout.nameRequired')
  assert.equal(fields.find(node => node.id === 'input_1108')?.props?.errorKey, undefined)
  session.records.business.supplierDraft.name = 'Saved customer prose: prototype preview'
  fields = view('supplier_new', session)
  assert.equal(fields.find(node => node.id === 'input_1108')?.props?.errorKey, 'supplierLayout.emailInvalid')
  session.records.business.error = undefined
  assert.ok(view('supplier_new', session).filter(node => node.component === 'input').every(node => !node.props?.errorKey))
  assert.equal(session.records.business.supplierDraft.name, 'Saved customer prose: prototype preview')
})

test('supplier tasks keep their financial controls and review the exact settlement snapshot', () => {
  const session = initial()
  session.records.business.settlement = { id: 'review', recordId: 'sp224', kind: 'payment', amount: '50.00',
    currency: 'GBP', date: '2026-11-06', account: 'Main account', accountId: 'main' }
  const result = view('supplier_pay_new_confirm', session)
  const review = result.find(node => node.id === 'business-supplier-payment-review')!
  assert.deepEqual(review.presentation, { kind: 'facts', label: 'c0', value: 'c1', numericRows: [0] })
  assert.deepEqual((review.props?.rows as Record<string, string>[]).map(row => row.c1),
    ['50.00 GBP', '2026-11-06', 'Main account · GBP'])
  assert.ok(result.some(node => node.id === 'button_3265'))
  assert.ok(result.some(node => node.id === 'button_3266'))
  assert.ok(!result.some(node => node.id === 'business-allocation-sp224-original'))
  assert.ok(view('supplier_bill', session).some(node => node.id === 'business-allocation-sp224-original'))
})

test('payables retain document tabs, recording guidance and a truthful filtered empty result', () => {
  const session = initial()
  session.fields['payables:select_2332'] = 'Overdue'
  const result = view('payables', session)
  for (const id of ['tab_bar_2331', 'paragraph_2339', 'select_2332', 'supplier-payables-empty']) {
    assert.ok(result.some(node => node.id === id), id)
  }
  assert.ok(!result.some(node => node.id === 'business-payable-sp224'))
  assert.ok(view('suppliers').some(node => node.id === 'paragraph_2435'))
  assert.ok(view('supplier_bill').some(node => node.id === 'badge_2027'))
  assert.ok(view('supplier_bill').some(node => node.id === 'paragraph_2029'))
})

test('customer search explains no results without removing its Clients creation doorway', () => {
  const session = initial()
  session.fields['customer_picker:input_945'] = 'No such customer'
  const result = view('customer_picker', session)
  assert.ok(result.some(node => node.id === 'supplier-customer-no-matches' && node.props?.textKey === 'noMatches'))
  assert.ok(result.some(node => node.id === 'button_952'))
  session.fields['customer_picker:input_945'] = 'Oak'
  assert.ok(!view('customer_picker', session).some(node => node.id === 'supplier-customer-no-matches'))
})

test('the supplier second page uses the shared footer and keeps the Harbour doorway', () => {
  const session = initial()
  const projected = projectFinanceRecords(screens.suppliers_page_2!, 'suppliers_page_2', session, screens)
  const result = presentFinanceList(projected, 'suppliers_page_2', session, screens,
    { empty: 'No matching records.', clear: 'Clear search', count: count => `${count} matching records` })
  assert.deepEqual(result.pagination, { home: 'suppliers', page: 1, pageSize: 3, pageCount: 2, total: 4 })
  assert.ok(!nodes(result.screen.content).some(node => node.id === 'button_2292'))
  assert.ok(nodes(result.screen.content).some(node => node.id === 'business-supplier-cafe'))
})
