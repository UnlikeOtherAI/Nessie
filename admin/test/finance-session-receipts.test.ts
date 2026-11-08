import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { editReceiptField, receiptFieldValues, projectReceiptRecord } from '../src/components/features/finance/receipt-record'
import { editReceiptLineField } from '../src/components/features/finance/receipt-lines'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import { agentFieldChange } from '../src/components/features/finance/agent-model'
import { getReceipt, receiptMinor, receiptMoney, receiptsForMovement } from '../src/components/features/finance/receipt-model'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'
import { selectLedgerMovement } from '../src/components/features/finance/ledger-model'

const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const initial = (): FinanceSession => ({ state: {}, records: initialFinanceRecords(), fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const run = (session: FinanceSession, screen: string, id: string, destination?: string) => applyFinanceCommand(session,
  { screen, nodeId: id, actions: nodes(projectReceiptRecord(screens[screen]!, screen, session).content)
    .find(node => node.id === id)?.interaction ?? (destination ? [{ type: 'navigation', targetRoute: destination }] : []) })
const edit = (session: FinanceSession, screen: string, values: Record<string, string>): FinanceSession => {
  for (const [id, value] of Object.entries(values)) session = editReceiptField(session, screen, id, value)
    ?? editReceiptLineField(session, screen, id, value)
    ?? setFinanceSearch(session, screen, id, value)
  return session
}
const text = (screen: string, session: FinanceSession) =>
  JSON.stringify(projectReceiptRecord(screens[screen]!, screen, session))

test('C02-001/C07-001: all ten linked-editor fields commit to one record and cancel restores only its draft', () => {
  let session = edit(initial(), 'linked_receipt_edit', { select_374: 'Credit note', input_375: 'Changed supplier',
    input_376: 'REV-02', input_377: '2026-11-03', select_378: 'EUR — Euro', input_380: '70.00', input_381: '14.00',
    input_382: '84.00', select_383: 'Travel', input_384: 'Changed tag' })
  session.fields['invoice_new:unrelated'] = 'keep'
  session = run(session, 'linked_receipt_edit', 'button_387').session
  assert.deepEqual(Object.entries(receiptFieldValues('receipt_review', session))
    .filter(([id]) => id !== 'supplier-tax-treatment').map(([, value]) => value), ['Credit note', 'Changed supplier',
    'REV-02', '2026-11-03', 'EUR — Euro', '70.00', '14.00', '84.00', 'Travel', 'Changed tag'])
  for (const screen of ['receipts', 'ready_queue', 'receipt_ready_linked', 'receipt_history']) {
    if (screen !== 'ready_queue') assert.match(text(screen, session), /Changed supplier/)
    const facts = nodes(projectReceiptRecord(screens.receipt_ready_linked!, 'receipt_ready_linked', session).content)
      .find(node => node.id === 'table_2414')!
    assert.doesNotMatch(JSON.stringify(facts), /£120/)
  }
  session = edit(session, 'linked_receipt_edit', { input_375: 'Unsaved' })
  session = run(session, 'linked_receipt_edit', 'button_388').session
  assert.equal(receiptFieldValues('linked_receipt_edit', session).input_375, 'Changed supplier')
  assert.equal(session.fields['invoice_new:unrelated'], 'keep')
})

test('C02-002: manual creation retains unknown versus zero, reason and identity; repeated save is idempotent', () => {
  let session = edit(initial(), 'receipt_manual', { input_307: 'Manual supplier', input_308: 'MAN-02',
    input_309: '2026-11-04', select_310: 'EUR — Euro', input_312: '', input_313: '0', input_314: '42.00',
    select_315: 'Travel', input_316: 'Manual tag', input_319: 'Paper original checked' })
  session = run(session, 'receipt_manual', 'button_320').session
  const saved = getReceipt(session, 'manual-1')!
  assert.equal(saved.values.net, '')
  assert.equal(saved.values.tax, '0')
  assert.equal(saved.values.reason, 'Paper original checked')
  assert.equal(saved.sources.length, 0)
  assert.equal(getReceipt(session, 'office')!.values.supplier, 'OfficeLab')
  assert.match(text('receipts', session), /Manual supplier/)
  assert.equal(receiptFieldValues('receipt_review', session).input_286, 'Manual supplier')
  const count = Object.keys(session.records.receipts.byId).length
  session = run(session, 'receipt_manual', 'button_320').session
  assert.equal(Object.keys(session.records.receipts.byId).length, count)
})

for (const [screen, input, save, id, value, invalid] of [
  ['receipt_fx', 'input_1992', 'button_1995', 'eurotrain', '72.34', 'NaN'],
  ['receipt_jpy', 'input_2014', 'button_2016', 'tokyo', '1501', '1200.50'],
  ['receipt_kwd', 'input_2004', 'button_2006', 'kuwait', '13.456', '12.3456'],
] as const) test(`C03-001/002/003: ${id} consumes edits, validates precision and retains Ready on reopen`, () => {
  let session = edit(initial(), screen, { [input]: invalid })
  let result = run(session, screen, save)
  assert.equal(result.destination, screen)
  assert.equal(getReceipt(result.session, id)!.status, 'Needs review')
  assert.match(text(screen, result.session), /receipts.validation.amount/)
  session = edit(result.session, screen, { [input]: value })
  result = run(session, screen, save)
  assert.equal(getReceipt(result.session, id)!.values.total, value)
  assert.equal(getReceipt(result.session, id)!.status, 'Ready')
  assert.equal(resolveFinanceDestination(screen, result.session), `${screen}_ready`)
  assert.ok(text(`${screen}_ready`, result.session).includes(receiptMoney(value, getReceipt(result.session, id)!.values.currency)))
})

test('currency parser rejects nonfinite, exponent, signed and excessive minor-unit values without rounding', () => {
  for (const value of ['Infinity', 'NaN', '1e2', '-1', '0.001', '', '900719925474099999']) {
    assert.equal(receiptMinor(value, 'GBP'), undefined, value)
  }
  assert.equal(receiptMinor('0', 'GBP'), 0)
  assert.equal(receiptMinor('12.345', 'KWD'), 12345)
  assert.equal(receiptMinor('1200.1', 'JPY'), undefined)
})

test('C02-005: invalid totals block Ready, retain the draft and accept a correction', () => {
  let session = edit(initial(), 'receipt_review', { input_292: '25' })
  let result = run(session, 'receipt_review', 'button_4104')
  assert.equal(result.destination, 'receipt_review')
  assert.equal(getReceipt(result.session, 'office')!.status, 'Needs review')
  assert.equal(getReceipt(result.session, 'office')!.values.tax, '20.00')
  assert.equal(receiptFieldValues('receipt_review', result.session).input_292, '25')
  session = edit(result.session, 'receipt_invalid', { input_2401: '20.00' })
  session = run(session, 'receipt_invalid', 'button_1930').session
  result = run(session, 'receipt_review', 'button_4104')
  assert.equal(getReceipt(result.session, 'office')!.status, 'Ready')
  assert.deepEqual(result.session.records.movements, initial().records.movements)
})

test('C02-007: ordinary dirty Back stages a scoped save/discard/keep decision', () => {
  let session = edit(initial(), 'receipt_review', { input_286: 'Draft supplier' })
  const original = getReceipt(session, 'office')!
  let result = run(session, 'receipt_review', 'button_5428')
  assert.equal(result.destination, 'receipt_review')
  assert.equal(result.session.records.receipts.pendingLeave?.receiptId, 'office')
  result = run(result.session, 'receipt_review', 'receipt-leave-keep', 'receipt_review')
  assert.equal(receiptFieldValues('receipt_review', result.session).input_286, 'Draft supplier')
  result = run(result.session, 'receipt_review', 'button_5428')
  result = run(result.session, 'receipt_review', 'receipt-leave-discard', 'receipt_review')
  assert.equal(getReceipt(result.session, 'office'), original)
  assert.equal(receiptFieldValues('receipt_review', result.session).input_286, 'OfficeLab')
  assert.equal(result.destination, 'review_queue')
})

test('C04-001/002: duplicate Continue stages, Confirm commits once, later cancellation preserves history', () => {
  let session = edit(initial(), 'duplicate_compare', { select_2386: 'Email copy' })
  session = run(session, 'duplicate_compare', 'button_477').session
  assert.equal(session.records.receipts.duplicate.kind, 'pending')
  assert.match(text('duplicate_confirm', session), /Keep the email copy/)
  session = run(session, 'duplicate_confirm', 'button_481').session
  assert.equal(getReceipt(session, 'office')!.status, 'Duplicate')
  assert.equal(getReceipt(session, 'office-email')!.movementId, 'office')
  const decision = session.records.receipts.duplicate
  session = run(session, 'duplicate_confirm', 'button_481').session
  assert.equal(session.records.receipts.duplicate.revision, decision.revision)
  session = edit(session, 'duplicate_compare', { select_2386: 'First upload' })
  session = run(session, 'duplicate_compare', 'button_477').session
  session = run(session, 'duplicate_confirm', 'button_482').session
  assert.deepEqual(session.records.receipts.duplicate, decision)
  assert.match(text('duplicate_history', session), /Email copy kept/)
})

test('C04-003: separation reason is committed, not read from a later unconfirmed form', () => {
  let session = edit(initial(), 'duplicate_separate', { input_484: 'Different goods: paper and ink' })
  session = run(session, 'duplicate_separate', 'button_486').session
  session = edit(session, 'duplicate_separate', { input_484: 'Unconfirmed overwrite' })
  assert.match(text('duplicate_history', session), /Different goods: paper and ink/)
  assert.doesNotMatch(text('duplicate_history', session), /Unconfirmed overwrite/)
})

test('C04-004: unresolved conflict stays put; chosen total merges into the draft without losing supplier/tags', () => {
  let session = edit(initial(), 'receipt_review', { input_286: 'Corrected supplier', input_295: 'Urgent' })
  let result = run(session, 'receipt_conflict', 'button_438')
  assert.equal(result.destination, 'receipt_conflict')
  session = edit(result.session, 'receipt_conflict', { select_437: 'Latest value: £126.00' })
  session = run(session, 'receipt_conflict', 'button_438').session
  assert.equal(receiptFieldValues('receipt_review', session).input_286, 'Corrected supplier')
  assert.equal(receiptFieldValues('receipt_review', session).input_295, 'Urgent')
  assert.equal(receiptFieldValues('receipt_review', session).input_293, '126.00')
  assert.equal(getReceipt(session, 'office')!.values.total, '120.00')
})

test('C03-005/006/008/009: lines commit with stable identity, totals block Ready and removal restores eligibility', () => {
  let session = edit(initial(), 'receipt_lines', { input_324: '3', input_325: '25.00', input_327: '75.00', input_328: '0%' })
  session = run(session, 'receipt_lines', 'button_332').session
  assert.equal(getReceipt(session, 'office')!.lines[0]!.quantity, '3')
  assert.match(text('receipt_lines', session), /£75.00/)
  assert.equal(run(session, 'receipt_review', 'button_4104').destination, 'receipt_review')
  session = edit(session, 'receipt_review', { input_291: '75.00', input_292: '0.00', input_293: '75.00' })
  session = run(session, 'receipt_review', 'button_4104').session
  assert.equal(getReceipt(session, 'office')!.status, 'Ready')
  session = run(session, 'receipt_lines', 'button_333').session
  session = edit(session, 'receipt_line_new', { input_336: 'Shipping', input_337: 'Infinity', input_338: '5.00' })
  assert.equal(run(session, 'receipt_line_new', 'button_342').destination, 'receipt_line_new')
  session = edit(session, 'receipt_line_new', { input_337: '1', select_340: 'Zero rated' })
  session = run(session, 'receipt_line_new', 'button_342').session
  assert.equal(getReceipt(session, 'office')!.lines.length, 2)
  session = run(session, 'receipt_line_new', 'button_342').session
  assert.equal(getReceipt(session, 'office')!.lines.length, 2)
  const line = getReceipt(session, 'office')!.lines[1]!
  session = run(session, 'receipt_lines', `receipt-line-edit:${line.id}`).session
  session = run(session, 'receipt_line_new', 'receipt-line-remove').session
  assert.equal(getReceipt(session, 'office')!.lines.length, 1)
})

test('C03-007: line readback formats KWD at three places and never substitutes GBP', () => {
  let session = edit(initial(), 'receipt_review', { select_289: 'KWD — Kuwaiti dinar' })
  session = run(session, 'receipt_review', 'button_301').session
  session = run(session, 'receipt_lines', 'button_333').session
  session = edit(session, 'receipt_line_new', { input_336: 'Three-place line', input_338: '12.345' })
  session = run(session, 'receipt_line_new', 'button_342').session
  assert.match(text('receipt_lines', session), /12.345/)
  assert.doesNotMatch(text('receipt_lines', session), /£12.35/)
})

for (const [screen, save, id, total] of [['damaged_manual', 'button_2984', 'damaged', 'input_2982'],
  ['locked_manual', 'button_3070', 'locked', 'input_3068'], ['locked_review', 'button_3015', 'locked', 'input_3012'],
  ['internet_review', 'button_2381', 'internet', 'input_2379']] as const) {
  test(`C06-001/C05-002: ${screen} saves actual supported values with finite validation`, () => {
    let session = edit(initial(), screen, { [total]: 'Infinity' })
    const result = run(session, screen, save)
    assert.equal(result.destination, screen)
    session = edit(result.session, screen, { [total]: id === 'damaged' ? '75.00' : id === 'internet' ? '48.00' : '180.00' })
    session = run(session, screen, save).session
    assert.notEqual(getReceipt(session, id)!.status, 'Failed')
    assert.notEqual(getReceipt(session, id)!.values.total, 'Infinity')
  })
}

test('C06-004/005/007: accepting capture retains order before review; completion uses normal Ready capabilities', () => {
  let session = run(initial(), 'scan_pages', 'button_3024').session
  session = run(session, 'scan_reordered', 'button_3033').session
  let receipt = getReceipt(session, 'office')!
  assert.equal(receipt.status, 'Processing')
  assert.deepEqual(receipt.sources.find(source => source.id === receipt.sourceId)!.pages, ['items', 'front'])
  session = run(session, 'receipt_processing', 'receipt-processing-check', 'receipt_review').session
  session = run(session, 'receipt_review', 'button_4104').session
  assert.equal(resolveFinanceDestination('receipt_review', session), 'receipt_ready_linked')
  assert.match(text('receipt_ready_linked', session), /Edit receipt/)
  session = run(session, 'scan_pages', 'button_3023').session
  session = run(session, 'scan_one_page', 'button_3030').session
  receipt = getReceipt(session, 'office')!
  assert.equal(receipt.status, 'Processing')
  assert.deepEqual(receipt.sources.find(source => source.id === receipt.sourceId)!.pages, ['front'])
})

test('C02-006/C04-005: receipt link pins its retained movement rather than ambient imported selection', () => {
  let session = initial()
  session.state.finance_movement = 'import-cleaners'
  session = run(session, 'receipt_match_confirm', 'button_539').session
  assert.equal(session.state.finance_movement, 'office')
  assert.equal(getReceipt(session, 'office')!.movementId, 'office')
  assert.equal(receiptsForMovement(session, 'office').length, 1)
  assert.deepEqual(session.records.movements, initial().records.movements)
})

test('C02-008/C04-009/C07-005: delete retires only its document graph and preserves Harbour and cash', () => {
  let session = initial()
  const harbour = getReceipt(session, 'harbour')!
  session = run(session, 'receipt_delete', 'button_393').session
  assert.equal(getReceipt(session, 'harbour'), harbour)
  for (const route of ['receipt_source', 'linked_receipt_edit', 'receipt_processing', 'evidence_view', 'scan_single_source']) {
    assert.equal(resolveFinanceDestination(route, session), 'receipt_deleted', route)
  }
  assert.equal(resolveFinanceDestination('receipt_ready', session), 'receipt_ready')
  assert.equal(resolveFinanceDestination('transaction', session), 'transaction')
  assert.equal(resolveFinanceDestination('duplicate_compare', session), 'duplicates')
  assert.ok(getReceipt(session, 'office-email')!.sources[0]!.available)
  assert.equal(getReceipt(session, 'office')!.sources[0]!.available, false)
})

test('C02-003: bulk category uses selected stable IDs and snapshots counts; empty selection cannot succeed', () => {
  let session = initial()
  session = setFinanceSearch(session, 'receipt_bulk', 'collection-select:receipts:harbour', 'true')
  session = run(session, 'receipt_bulk', 'button_547').session
  session = setFinanceSearch(session, 'bulk_category', 'select_551', 'Travel')
  session = run(session, 'bulk_category', 'button_552').session
  assert.equal(getReceipt(session, 'office')!.values.category, 'Office supplies')
  assert.equal(getReceipt(session, 'harbour')!.values.category, 'Travel')
  assert.deepEqual(session.records.receipts.bulkResult?.updated, ['harbour'])
  assert.match(text('bulk_result', session), /1 receipts updated to Travel/)
  assert.equal(run(session, 'bulk_category', 'button_552').session.records.receipts.byId, session.records.receipts.byId)
  assert.equal(run(initial(), 'bulk_category', 'button_552').destination, 'bulk_category')
})

test('C02-004: applied receipt filters consume values and reject reversed dates', () => {
  let session = edit(initial(), 'receipt_filters', { input_65: 'OfficeLab', input_66: '2026-11-30', input_67: '2026-11-01' })
  assert.equal(run(session, 'receipt_filters', 'button_73').destination, 'receipt_filters')
  session = edit(session, 'receipt_filters', { input_66: '2026-11-01', input_67: '2026-11-30' })
  session = run(session, 'receipt_filters', 'button_73').session
  assert.equal(session.records.receipts.filter?.supplier, 'OfficeLab')
  session = run(session, 'receipt_filtered', 'button_78').session
  assert.equal(session.records.receipts.filter, undefined)
})

test('C06-003: completed damaged/locked recovery reopens Ready and processing inspection does not downgrade it', () => {
  for (const [editor, save, review, confirm, ready] of [
    ['damaged_manual', 'button_2984', 'damaged_review', 'button_2992', 'damaged_ready'],
    ['locked_manual', 'button_3070', 'locked_manual_review', 'button_3075', 'locked_manual_ready'],
  ]) {
    let session = run(initial(), editor!, save!).session
    session = run(session, review!, confirm!).session
    assert.equal(resolveFinanceDestination(review!, session), ready)
    if (editor === 'damaged_manual') {
      session = run(session, 'damaged_processing', 'button_2974').session
      assert.equal(getReceipt(session, 'damaged')!.status, 'Ready')
    }
  }
})

test('C04-008: local delivery retains its reviewed snapshot/reference and repeats inspect the same outcome', () => {
  let session = run(initial(), 'receipt_review', 'button_4104').session
  session = agentFieldChange(session, 'agent_access', 'checkbox_1730', 'true')!
  session = run(session, 'agent_access', 'button_1731').session
  session = run(session, 'agent_xero', 'button_2517').session
  const delivery = getReceipt(session, 'office')!.delivery!
  assert.equal(delivery.status, 'created')
  assert.match(text('receipt_ready_linked', session), new RegExp(delivery.id))
  session = run(session, 'agent_xero', 'button_2517').session
  assert.equal(getReceipt(session, 'office')!.delivery, delivery)
  assert.deepEqual(session.records.movements, initial().records.movements)
})
import { withReceiptRoute, receiptNavigationPath } from '../src/components/features/finance/receipt-route'

test('record addresses restore the explicit receipt after a different selection and isolate its editor draft', () => {
  let session = edit(initial(), 'receipt_manual', { input_307: 'A second receipt', input_314: '42' })
  session = run(session, 'receipt_manual', 'button_320').session
  const office = withReceiptRoute(session, 'office')
  const path = receiptNavigationPath('receipt_review', office)
  assert.equal(path, '/finance/receipt_review?receipt=office')
  assert.equal(receiptFieldValues('receipt_review', office).input_286, 'OfficeLab')
  session = edit(office, 'receipt_review', { input_286: 'Office draft' })
  session = edit(withReceiptRoute(session, 'manual-1'), 'receipt_review', { input_286: 'Manual draft' })
  assert.equal(receiptFieldValues('receipt_review', withReceiptRoute(session, 'office')).input_286, 'Office draft')
  assert.equal(receiptFieldValues('receipt_review', withReceiptRoute(session, 'manual-1')).input_286, 'Manual draft')
  assert.equal(resolveFinanceDestination('receipt_source', withReceiptRoute(session, 'missing')), 'receipt_deleted')
})

test('C07-002: new-transaction evidence choices stay in their draft and never mutate saved associations', () => {
  let session = initial()
  session = run(session, 'new_transaction_evidence', 'button_3393').session
  assert.equal(getReceipt(session, 'office')!.movementId, 'office')
  assert.equal(session.records.receipts.movementTask?.evidenceReceiptId, undefined)
  session = run(session, 'new_transaction_evidence_pick', 'section_3400').session
  assert.equal(session.records.receipts.movementTask?.evidenceReceiptId, 'office')
  assert.equal(getReceipt(session, 'office')!.movementId, 'office')
  assert.deepEqual(session.records.movements, initial().records.movements)
})

test('existing evidence unlink changes its association while preserving its retained original', () => {
  let session = run(initial(), 'transaction_evidence', 'button_3393').session
  assert.equal(getReceipt(session, 'office')!.movementId, undefined)
  assert.ok(getReceipt(session, 'office')!.sources[0]!.available)
  session = run(session, 'transaction_evidence_pick', 'section_3400').session
  assert.equal(getReceipt(session, 'office')!.movementId, 'office')
})

test('manual attachment/replacement handoffs carry a stable receipt ID for the file-handling tranche', () => {
  let session = edit(initial(), 'receipt_manual', { input_307: 'Manual attachment', input_314: '42' })
  session = run(session, 'receipt_manual', 'button_321').session
  assert.equal(session.records.receipts.sourceTask?.receiptId, 'manual-1')
  assert.equal(session.records.receipts.sourceTask?.mode, 'attach')
  session = run(session, 'receipt_review', 'receipt-leave-save', 'receipt_review').session
  assert.equal(getReceipt(session, 'manual-1')!.values.supplier, 'Manual attachment')
  assert.equal(session.records.receipts.sourceTask?.receiptId, 'manual-1')
  session = run(session, 'receipt_failed', 'button_412').session
  assert.equal(session.records.receipts.sourceTask?.receiptId, 'damaged')
})

test('deleting OfficeLab never retires Harbour evidence through the generic movement viewer', () => {
  const session = selectLedgerMovement(run(initial(), 'receipt_delete', 'button_393').session, 'harbour')
  assert.equal(resolveFinanceDestination('evidence_view', session), 'evidence_view')
  assert.ok(!nodes(projectReceiptRecord(screens.transaction_evidence_pick!, 'transaction_evidence_pick', session).content)
    .some(node => node.id === 'section_3400'))
})
