import { creditedInvoiceFixture } from './support/finance-credit-fixture'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { commitSettlement } from '../src/components/features/finance/business-settlement'
import { type MockNode, type MockScreen } from '../src/components/features/finance/mock-types'
import { reduceCashCorrection } from '../src/components/features/finance/cash-correction'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { financeMovement } from '../src/components/features/finance/ledger-model'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const source = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const screens = financeInventory(source)
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const view = (id: string, session: FinanceSession) => flatten(financePresentation(
  projectFinanceRecords(screens[id]!, id, session, screens)).content)
const rows = (nodes: MockNode[], id: string) =>
  nodes.find(node => node.id === id)?.props?.rows as Record<string, string>[]

test('existing-payment review names original cash, capacity and exact reviewed allocation without mutation', () => {
  const session = applyFinanceCommand(initial(), { screen: 'payment_pick', nodeId: 'section_1881',
    actions: [{ type: 'navigation', targetRoute: 'payment_link_confirm' }] }).session
  const before = structuredClone(session)
  const facts = rows(view('payment_link_confirm', session), 'payment-cash-facts')
  assert.ok(facts.some(row => row.labelKey === 'paymentTasks.cashAmount' && row.c1 === '£750.00'))
  assert.ok(facts.some(row => row.labelKey === 'paymentTasks.allocated' && row.c1 === '£750.00'))
  assert.ok(facts.some(row => row.labelKey === 'paymentTasks.availableBefore' && row.c1 === '£750.00'))
  assert.deepEqual(session, before)
})

test('payment review reads its immutable draft and ignores another task on the same invoice', () => {
  const session = initial()
  session.records.business.settlement = { id: 'new-payment_new_013-1', recordId: 'inv013', amount: '123.45',
    date: '2026-11-06', account: 'Reserve bank', accountId: 'reserve', currency: 'GBP', kind: 'payment' }
  const facts = rows(view('payment_review_013', session), 'payment-draft-facts')
  assert.deepEqual(facts.map(row => row.c1), ['£123.45', '2026-11-06', 'Reserve bank · GBP'])
  session.records.business.settlement.id = 'another-task'
  assert.equal(rows(view('payment_review_013', session), 'payment-draft-facts'), undefined)
})

test('refund result reads the committed allocation and original cash rather than an edited draft', () => {
  let session = initial()
  session = creditedInvoiceFixture(session, 120000)
  session = commitSettlement(session, { id: 'new-customer_refund-1', recordId: 'inv014', amount: '123.45',
    date: '2026-11-06', account: 'Reserve bank', accountId: 'reserve', currency: 'GBP', kind: 'refund' })
  session.records.business.settlement = { ...session.records.business.settlement!, amount: '999.99', account: 'Main account' }
  session.records.business.selectedAllocation = 'inv014-original'
  const facts = rows(view('customer_refund_done', session), 'payment-cash-facts')
  assert.ok(facts.some(row => row.labelKey === 'paymentTasks.cashAmount' && row.c1 === '-£123.45'))
  assert.ok(facts.some(row => row.labelKey === 'paymentTasks.account' && row.c1 === 'Reserve bank · GBP'))
  assert.ok(facts.some(row => row.labelKey === 'paymentTasks.allocated' && row.c1 === '£123.45'))
})

test('overage result retains one original cash record and exposes the canonical unused capacity', () => {
  let session = initial()
  session = applyFinanceCommand(session, { screen: 'payment_overage', nodeId: 'button_3280', actions: [] }).session
  session = applyFinanceCommand(session, { screen: 'payment_overage_review', nodeId: 'button_3283', actions: [] }).session
  const facts = rows(view('payment_overage_done', session), 'payment-cash-facts')
  assert.ok(facts.some(row => row.labelKey === 'paymentTasks.cashAmount' && row.c1 === '£800.00'))
  assert.ok(facts.some(row => row.labelKey === 'paymentTasks.unallocated' && row.c1 === '£50.00'))
  assert.equal(financeMovement(session, 'oak014-overage')?.amount, '800.00')
})

test('correction review and result declare semantic facts while keeping original and dated adjustment separate', () => {
  let session = initial()
  session.fields = { 'expense_correction:input_3227': '2026-11-09', 'expense_correction:input_3228': '110.25',
    'expense_correction:input_3229': 'Supplier charge corrected' }
  session = reduceCashCorrection({ screen: 'expense_correction', nodeId: 'button_3231', actions: [] }, { session }).session
  const review = view('expense_correction_review', session).find(node => node.id === 'cash-correction-facts')!
  assert.equal(review.presentation?.kind, 'facts')
  assert.ok((review.props!.rows as Record<string, string>[]).some(row => row.c1?.includes('£110.25')))
  assert.ok((review.props!.rows as Record<string, string>[]).some(row => row.c1 === 'Main account'))
  assert.ok((review.props!.rows as Record<string, string>[]).some(row => row.c1 === 'Office supplies'))
  session = reduceCashCorrection({ screen: 'expense_correction_review', nodeId: 'button_3234', actions: [] }, { session }).session
  assert.equal(view('expense_correction_done', session).find(node => node.id === review.id)?.presentation?.kind, 'facts')
  assert.equal(financeMovement(session, 'office')?.amount, '-120.00')
  const correction = session.records.ledger.corrections[session.records.ledger.selectedCorrectionId!]!
  assert.equal(financeMovement(session, correction.movementId)?.amount, '9.75')
})

test('amount feedback appears only after domain rejection and preserves committed customer prose', () => {
  const session = initial()
  session.fields['payment_new_013:input_2770'] = '0'
  assert.equal(view('payment_new_013', session).find(node => node.id === 'input_2770')?.props?.errorKey, undefined)
  session.records.business.error = 'settlement'
  session.records.business.invoices.inv013.notes = 'Prototype is the customer’s project name; do not remove it.'
  const nodes = view('payment_new_013', session)
  assert.equal(nodes.find(node => node.id === 'input_2770')?.props?.errorKey, 'paymentTasks.amountError')
  assert.equal(nodes.find(node => node.id === 'payment-saved-notes')?.props?.text,
    session.records.business.invoices.inv013.notes)
})

test('fully paid credited invoices expose the authored refund choices without consuming an allocation', () => {
  let session = initial()
  assert.equal(view('customer_refund', session).some(node => node.id === 'payment-refund-options'), false)
  session = commitSettlement(session, { id: 'paid-remainder', recordId: 'inv014', amount: '750.00',
    date: '2026-11-04', account: 'Main account', accountId: 'main', currency: 'GBP', kind: 'payment' })
  session = creditedInvoiceFixture(session, 120000)
  const before = structuredClone(session)
  const entry = view('customer_refund', session).find(node => node.id === 'payment-refund-options')!
  assert.deepEqual(entry.interaction, [{ type: 'navigation', targetRoute: 'paid_refund_pick' }])
  assert.deepEqual(session, before)
})
