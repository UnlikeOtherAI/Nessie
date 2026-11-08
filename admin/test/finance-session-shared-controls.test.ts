import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { financeStructure } from '../src/components/features/finance/finance-structure'
import { financeRecordParts } from '../src/components/features/finance/finance-collections'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { sharedFinanceFieldErrors } from '../src/components/features/finance/finance-field-errors'
import { scheduleEditor } from '../src/components/features/finance/schedule-model'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])

test('movement facts retain canonical rows; invoice lines and two-column histories remain tables', () => {
  const session = initial()
  const view = (id: string) => nodes(financePresentation(
    projectFinanceRecords(screens[id]!, id, session, screens)).content)
  const movement = view('transaction').find(node => node.component === 'table')!
  assert.equal(movement.presentation?.kind, 'facts')
  assert.ok((movement.props!.rows as Record<string, string>[]).some(row => row.c0 === 'Amount' && row.c1 === '-£120.00'))
  assert.equal(view('income_saved').find(node => node.id === 'ledger-movement-details')!.presentation?.kind, 'facts')
  const history = view('account_history').find(node => node.id === 'table_2599')!
  assert.equal(history.presentation?.kind, 'table')
  const lines = view('invoice').find(node => node.id === 'business-invoice-lines')!
  assert.equal(lines.presentation?.kind, 'table')
  assert.equal(view('transaction_history').some(node => node.component === 'table' && node.presentation?.kind === 'facts'), false)
  assert.equal(financeStructure({ id: 'unknown-two-column', component: 'table', props: {
    columns: [{ key: 'item', label: 'Item' }, { key: 'total', label: 'Total' }], rows: [],
  } }).presentation, undefined)
})

test('authored tables declare structure and explicit comparisons retain their columns', () => {
  const tables = Object.values(screens).flatMap(screen => nodes(financePresentation(screen).content))
    .filter(node => node.component === 'table')
  assert.ok(tables.length > 60)
  assert.deepEqual(tables.filter(node => !node.presentation).map(node => node.id), [])
  const comparison = tables.find(node => node.id === 'table_537')!
  assert.deepEqual(comparison.props!.columns, nodes(screens.receipt_match_confirm!.content)
    .find(node => node.id === comparison.id)!.props!.columns)
  assert.deepEqual(comparison.presentation, { kind: 'table', stack: false })
  assert.equal(tables.find(node => node.id === 'table_2865')!.presentation?.kind, 'calendar')
})

test('record lane extraction excludes hidden titles and preserves visible supporting nodes and identity', () => {
  const hidden: MockNode = { id: 'hidden', component: 'text', visibility: {
    condition: { type: 'state_equals', key: 'show', equals: true } }, props: { text: 'Private obsolete title' } }
  const title: MockNode = { id: 'title', component: 'text', props: { text: 'Long supplier name' } }
  const detail: MockNode = { id: 'detail', component: 'text', props: { text: 'Date · account · reference' } }
  const amount: MockNode = { id: 'amount', component: 'text', props: { text: '−£9,999,999,999.99' } }
  const selection: MockNode = { id: 'select-row', component: 'checkbox', props: { label: 'Select this record' } }
  const row: MockNode = { id: 'stable-row', component: 'section', children: [
    { id: 'label', component: 'stack', children: [hidden, title, detail] }, amount, selection,
    { id: 'open', component: 'icon' }], interaction: [{ type: 'navigation', targetRoute: 'transaction' }] }
  const parts = financeRecordParts(row, {})
  assert.equal(parts.node, row)
  assert.deepEqual(parts.title, [title])
  assert.deepEqual(parts.detail, [detail])
  assert.deepEqual(parts.value, [amount])
  assert.deepEqual(parts.selection, [selection])
})

test('field association follows existing rejected submits and retires with the owning error', () => {
  const session = initial()
  assert.deepEqual(sharedFinanceFieldErrors('transaction_new', session), {})
  session.records.ledger.error = { screen: 'transaction_new', key: 'amount' }
  assert.deepEqual(sharedFinanceFieldErrors('transaction_new', session), { input_621: 'ledgerValidation.amount' })
  assert.deepEqual(sharedFinanceFieldErrors('transaction_edit', session), {})
  const custom = scheduleEditor(session, 'schedule_custom')
  session.records.settings.scheduleEditor = { ...custom,
    values: { ...custom.values, interval: '0' }, error: 'scheduleInterval' }
  assert.deepEqual(sharedFinanceFieldErrors('schedule_custom', session), { input_2142: 'validation.scheduleInterval' })
  session.records.settings.scheduleEditor.error = undefined
  assert.deepEqual(sharedFinanceFieldErrors('schedule_custom', session), {})
})

test('a missing weekday is one choice-group error; the valid numeric interval stays valid', () => {
  const session = initial()
  const editor = scheduleEditor(session, 'schedule_weekly')
  session.records.settings.scheduleEditor = { ...editor,
    values: { ...editor.values, monday: 'false', wednesday: 'false' }, error: 'scheduleInterval' }
  assert.deepEqual(sharedFinanceFieldErrors('schedule_weekly', session), {
    checkbox_2136: { key: 'validation.scheduleWeekdays', group: 'finance-schedule-weekdays', render: true },
    checkbox_2137: { key: 'validation.scheduleWeekdays', group: 'finance-schedule-weekdays', render: false },
  })
})
