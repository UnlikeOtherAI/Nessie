import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { initialFinanceCollections } from '../src/components/features/finance/collection-model'
import { boundProps, type MockNode, type MockScreen } from '../src/components/features/finance/mock-types'
import { sharedFinanceFieldErrors } from '../src/components/features/finance/finance-field-errors'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const source = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const screens = financeInventory(source)
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => node.pane
  ? [] : [node, ...nodes(node.children ?? [])])
const view = (id: string, session = initial()) => nodes(
  projectFinanceRecords(screens[id]!, id, session, screens).content)

test('travel-tag rows retain their authored detail doorway without changing ordinary transactions', () => {
  for (const mode of ['train', 'bus', 'taxi']) {
    const row = view('transactions_tag_travel').find(node => node.id === `movement-travel-${mode}`)!
    assert.ok(row)
    assert.ok(row.interaction?.some(action => action.type === 'set_state' && action.value === `travel-${mode}`))
    assert.ok(row.interaction?.some(action => action.targetRoute === `travel_${mode}`))
    const ordinary = view('transactions').find(node => node.id === `movement-travel-${mode}`)!
    assert.ok(ordinary.interaction?.some(action => action.targetRoute === 'transaction'))
    assert.ok(view(`travel_${mode}`).some(node => node.interaction?.some(action =>
      action.targetRoute === 'transactions_tag_travel')))
  }
})

test('every applied criterion has its field label, including independent bounds and flags', () => {
  const session = initial()
  session.records.collections = initialFinanceCollections()
  session.records.collections.transactions.applied = { accountId: 'main', categoryId: 'office', kind: 'expense',
    tags: 'Customer tag', from: '2026-11-01', to: '2026-11-30', minimum: '5.00', maximum: '120.00', currency: 'GBP',
    missingReceipt: true, notReconciled: true }
  const projected = view('transactions_filtered', session)
  const facts = projected.find(node => node.id === 'paragraph_3315-facts')!
  const rows = facts.props!.rows as { labelKey: string; c1: string }[]
  assert.equal(rows.length, 9)
  assert.equal(rows.find(row => row.labelKey.endsWith('.minimum'))!.c1, '5.00')
  assert.equal(rows.find(row => row.labelKey.endsWith('.maximum'))!.c1, '120.00')
  assert.equal(rows.find(row => row.labelKey.endsWith('.tags'))!.c1, 'Customer tag')
  assert.ok(projected.some(node => node.props?.textKey === 'collections.missing'))
  assert.ok(projected.some(node => node.props?.textKey === 'collections.unreconciled'))
  assert.equal(projected.filter(node => node.props?.textKey === 'collections.missing').length, 1)
})

test('date and travel associations preserve the current bound value in one paragraph', () => {
  const session = initial()
  session.state.finance_day = '17'
  session.state.travel_tag = 'Customer tag with spaces'
  for (const [screen, id, value] of [
    ['transaction_calendar', 'paragraph_3666', '17'], ['transactions_calendar_day', 'paragraph_3667', '17'],
    ['transactions_tag_travel', 'paragraph_3558', 'Customer tag with spaces'],
    ['travel_train', 'paragraph_3504', 'Customer tag with spaces'],
    ['travel_bus', 'paragraph_3506', 'Customer tag with spaces'],
    ['travel_taxi', 'paragraph_3508', 'Customer tag with spaces'],
  ]) {
    const node = view(screen!, session).find(node => node.id === id)!
    assert.equal(node.component, 'paragraph')
    assert.equal(node.children, undefined)
    assert.ok(String(boundProps(node, session.state).text).includes(value!))
  }
})

test('each full editor publishes one existing Save and keeps evidence before final decisions', () => {
  for (const [id, save, final] of [['transaction_new', 'button_634', 'row_637'],
    ['transaction_edit', 'button_645', 'row_648']]) {
    const projected = view(id!)
    assert.equal(projected.filter(node => node.id === save).length, 1)
    assert.equal(projected.find(node => node.id === save)!.headerAction, 'save')
    const evidence = projected.findIndex(node => node.id === (id === 'transaction_new' ? 'button_3408' : 'button_3409'))
    assert.ok(evidence >= 0 && evidence < projected.findIndex(node => node.id === final))
  }
  assert.ok(!view('transaction_location').some(node => node.id === 'image_666'))
  assert.ok(!view('transactions_page_2').some(node => node.id === 'button_2276'))
})

test('transfer amount feedback marks only the fields refused by canonical precision validation', () => {
  const session = initial()
  session.records.ledger.error = { screen: 'transfer_new', key: 'amount' }
  session.fields['transfer_new:input_680'] = '0'
  assert.deepEqual(sharedFinanceFieldErrors('transfer_new', session), { input_680: 'ledgerValidation.amount' })
  session.fields['transfer_new:input_680'] = '10.00'
  session.fields['transfer_new:input_683'] = '0.001'
  assert.deepEqual(sharedFinanceFieldErrors('transfer_new', session), { input_683: 'ledgerValidation.amount' })
})
