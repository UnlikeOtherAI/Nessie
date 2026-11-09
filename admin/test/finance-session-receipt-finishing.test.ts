import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { projectReceiptRecord } from '../src/components/features/finance/receipt-projection'
import { editReceiptField } from '../src/components/features/finance/receipt-editor'
import { editReceiptLineField } from '../src/components/features/finance/receipt-lines'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const initial = (): FinanceSession => ({ state: {}, records: initialFinanceRecords(), fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'overview' })
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const nodes = (screen: string, session: FinanceSession) =>
  flatten(projectReceiptRecord(screens[screen]!, screen, session).content)
const run = (session: FinanceSession, screen: string, nodeId: string) => applyFinanceCommand(session, { screen, nodeId,
  actions: nodes(screen, session).find(node => node.id === nodeId)?.interaction ?? [] })

test('Line items reviews committed records; the existing dialog retains net and custom tax editing', () => {
  let session = initial()
  assert.equal(nodes('receipt_lines', session).some(node => node.component === 'input'), false)
  assert.ok(nodes('receipt_lines', session).some(node => node.id === 'receipt-line-edit:office-paper'))
  session = run(session, 'receipt_lines', 'receipt-line-edit:office-paper').session
  assert.ok(nodes('receipt_line_new', session).some(node => node.id === 'input_327'))
  for (const [id, value] of Object.entries({ input_336: 'Corrected paper', input_337: '3', input_338: '25.00',
    input_327: '74.00', input_328: '5%' })) session = editReceiptLineField(session, 'receipt_line_new', id, value)!
  session = run(session, 'receipt_line_new', 'button_342').session
  assert.equal(session.records.receipts.lineEditors.office?.errors.input_327, 'lineNet')
  assert.equal(session.records.receipts.lineEditors.office?.net, '74.00')
  assert.equal(session.records.receipts.byId.office!.lines[0]!.price, '50.00')
  session = editReceiptLineField(session, 'receipt_line_new', 'input_327', '75.00')!
  session = run(session, 'receipt_line_new', 'button_342').session
  assert.deepEqual(session.records.receipts.byId.office!.lines[0], { id: 'office-paper', description: 'Corrected paper',
    quantity: '3', price: '25.00', tax: '5%' })
  const summary = JSON.stringify(nodes('receipt_lines', session).find(node => node.id === 'receipt-line-totals'))
  assert.match(summary, /£78.75/)
  assert.match(summary, /£120.00/)
  assert.ok(nodes('receipt_lines', session).some(node => node.id === 'receipt-line-mismatch'))
  session = run(session, 'receipt_lines', 'receipt-line-edit:office-paper').session
  session = editReceiptLineField(session, 'receipt_line_new', 'input_338', '999.00')!
  session = run(session, 'receipt_line_new', 'button_343').session
  assert.equal(session.records.receipts.byId.office!.lines[0]!.price, '25.00')
  assert.equal(session.records.receipts.lineEditors.office, undefined)
})

for (const [screen, input, save, id, invalid, recovery, back, recoveryInput, correction, valid] of [
  ['receipt_jpy', 'input_2014', 'button_2016', 'tokyo', '1200.50', 'receipt_precision_error', 'button_9325',
    'input_2445', 'button_2446', '1501'],
  ['receipt_kwd', 'input_2004', 'button_2006', 'kuwait', '12.3456', 'kwd_precision_error', 'button_11403',
    'input_3498', 'button_3499', '13.456'],
] as const) test(`${id}: precision recovery shares the draft; Cancel never commits it`, () => {
  let session = editReceiptField(initial(), screen, input, invalid)!
  session = run(session, screen, save).session
  assert.equal(run(session, screen, 'receipt-precision-review').destination, recovery)
  assert.equal(run(session, recovery, back).destination, screen)
  assert.equal(session.records.receipts.pendingLeave, undefined)
  assert.equal(session.records.receipts.byId[id]!.status, 'Needs review')
  session = editReceiptField(session, recovery, recoveryInput, valid)!
  session = run(session, recovery, correction).session
  assert.equal(session.records.receipts.byId[id]!.values.total, valid)
  assert.equal(session.records.receipts.byId[id]!.status, 'Needs review')
  assert.equal(run(session, screen, save).session.records.receipts.byId[id]!.status, 'Ready')
})
