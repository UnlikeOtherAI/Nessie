import { invoiceEditorId, selectInvoiceEditor } from '../src/components/features/finance/business-model'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { businessFieldValues, projectBusinessRecord, setBusinessField } from '../src/components/features/finance/business-record'
import { invoiceTotals, settlements, selectInvoice, selectSupplier } from '../src/components/features/finance/business-model'
import { reallocateBusinessPayment } from '../src/components/features/finance/business-settlement'
import { presentFinanceList } from '../src/components/features/finance/finance-search'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'
import { editReceiptField } from '../src/components/features/finance/receipt-editor'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const execute = (session: FinanceSession, screen: string, nodeId: string, destination?: string) => {
  if (nodeId.startsWith('finance-unlink-') || nodeId.startsWith('finance-relink-')
    || nodeId === 'finance-reallocate-payment') destination ??= screen
  const view = projectBusinessRecord(screens[screen]!, screen, session)
  const actions = nodes(view.content).find(node => node.id === nodeId)?.interaction
    ?? nodes(screens[screen]!.content).find(node => node.id === nodeId)?.interaction ?? []
  return applyFinanceCommand(session, { screen, nodeId, actions: destination
    ? [{ type: 'navigation', targetRoute: destination }] : actions })
}
const field = (session: FinanceSession, screen: string, id: string, value: string): FinanceSession =>
  setBusinessField(session, screen, id, value) ?? { ...session, fields: { ...session.fields, [`${screen}:${id}`]: value } }
const view = (session: FinanceSession, id: string) => JSON.stringify(projectBusinessRecord(screens[id]!, id, session))

test('headers, currency, notes and shared line drafts commit together, with integer totals and ordinary readback', () => {
  let session = initial()
  for (const [id, value] of [['input_930', 'INV-999'], ['input_932', '2026-12-31'], ['select_934', 'EUR'],
    ['input_935', 'Consulting corrected'], ['finance-invoice-notes', 'Retained note']]) {
    session = field(session, 'invoice_new', id!, value!)
  }
  assert.equal(businessFieldValues('invoice_lines', session).input_2076, 'Consulting corrected')
  for (const [id, value] of [['input_2077', '2'], ['input_2078', '100'], ['input_2084', '3'],
    ['input_2085', '20'], ['select_2087', '20% VAT']]) session = field(session, 'invoice_lines', id!, value!)
  session = execute(session, 'invoice_lines', 'button_2091').session
  assert.deepEqual(invoiceTotals(selectInvoice(session, 'inv015')), { net: 26000, tax: 5200, total: 31200 })
  for (const id of ['invoice_draft', 'invoice_preview', 'invoice_design_draft_pdf', 'clients_customer', 'invoices']) {
    assert.match(view(session, id), /INV-999/)
    assert.match(view(session, id), /312/)
  }
  assert.match(view(session, 'invoice_preview'), /Retained note/)
  assert.equal(Object.keys(session.fields).filter(key => key.startsWith('invoice_lines:')).length, 0)
})

test('invalid dates and line amounts never save or issue, retain draft input and recover after correction', () => {
  for (const [screen, id, invalid] of [['invoice_new', 'input_932', ''], ['invoice_new', 'input_931', '2026-02-30'],
    ['invoice_lines', 'input_2084', ''], ['invoice_lines', 'input_2085', '-1'],
    ['invoice_lines', 'input_2085', '20.001'], ['invoice_lines', 'input_2084', 'NaN']]) {
    let session = field(initial(), screen!, id!, invalid!)
    const result = execute(session, screen!, screen === 'invoice_new' ? 'button_942' : 'button_2091')
    assert.equal(result.destination, screen)
    assert.ok(result.session.records.business.error)
    assert.equal(selectInvoice(result.session, 'inv015').status, 'draft')
    assert.equal(invoiceTotals(selectInvoice(result.session, 'inv015')).total, 60000)
    session = execute(result.session, screen!, 'finance-discard-invoice').session
    session = execute(session, 'invoice_new', 'button_942').session
    assert.equal(execute(session, 'invoice_issue', 'button_969').session.records.business.invoices.inv015.status, 'issued')
  }
})

test('preview deliberately snapshots the current draft while cancel and discard preserve the saved invoice', () => {
  let session = field(initial(), 'invoice_new', 'finance-invoice-notes', 'Unsaved preview')
  session = execute(session, 'invoice_new', 'button_943').session
  assert.match(view(session, 'invoice_preview'), /Unsaved preview/)
  assert.equal(selectInvoice(session, 'inv015').notes, '')
  session = execute(session, 'invoice_new', 'finance-discard-invoice').session
  assert.equal(selectInvoiceEditor(session).draft.notes, '')
})

test('remove, restore, retained-line save and deleted-draft recovery share one checkpoint', () => {
  let session = execute(initial(), 'invoice_lines', 'button_2081').session
  assert.equal(selectInvoiceEditor(session).draft.lines.length, 1)
  session = field(session, 'invoice_remainder_edit', 'input_3424', '2')
  session = execute(session, 'invoice_remainder_edit', 'button_3427').session
  assert.equal(invoiceTotals(selectInvoice(session, 'inv015')).total, 12000)
  assert.equal(resolveFinanceDestination('invoice_draft', session), 'invoice_remainder_draft')
  session = execute(session, 'invoice_line_removed', 'button_3422').session
  session = execute(session, 'invoice_lines', 'button_2091').session
  assert.equal(invoiceTotals(selectInvoice(session, 'inv015')).total, 66000)
  session = execute(session, 'invoice_draft', 'finance-delete-draft-confirm', 'invoices').session
  assert.equal(resolveFinanceDestination('invoice_remainder_draft', session), 'invoices')
  assert.equal(resolveFinanceDestination('invoice_design_draft', session), 'invoices')
  assert.doesNotMatch(view(session, 'invoices'), /INV-015/)
  session = execute(session, 'invoices', 'finance-restore-draft', 'invoice_draft').session
  assert.match(view(session, 'invoices'), /INV-015/)
  assert.equal(invoiceTotals(selectInvoice(session, 'inv015')).total, 66000)
})

test('retained design net, VAT and description are committed, including notes on every document review', () => {
  let session = execute(initial(), 'invoice_lines', 'button_2088').session
  session = field(session, 'invoice_design_edit', 'input_3460', 'Retained design')
  session = field(session, 'invoice_design_edit', 'input_3461', '200.00')
  session = field(session, 'invoice_design_edit', 'input_3462', '40.00')
  session = field(session, 'invoice_design_edit', 'finance-invoice-notes', 'Design note')
  session = execute(session, 'invoice_design_edit', 'button_3464').session
  assert.equal(invoiceTotals(selectInvoice(session, 'inv015')).total, 24000)
  for (const id of ['invoice_design_draft', 'invoice_design_issue_pdf', 'invoice_design_sent_pdf']) {
    assert.match(view(session, id), /Design note/)
    assert.match(view(session, id), /Retained design/)
    assert.match(view(session, id), /240/)
  }
})

test('reviewed payment values are immutable, create cash once, and cannot contaminate another invoice', () => {
  let session = field(initial(), 'payment_new_013', 'input_2770', '125.50')
  session = field(session, 'payment_new_013', 'input_2771', '2026-11-06')
  session = execute(session, 'payment_new_013', 'button_2774').session
  session = field(session, 'payment_new_013', 'input_2770', '1.00')
  session = execute(session, 'payment_review_013', 'button_2929').session
  assert.equal(settlements(session, 'inv013').due, 17450)
  assert.equal(session.records.movements['new-payment_new_013-1']?.amount, '125.50')
  assert.equal(session.records.movements['new-payment_new_013-1']?.date, '2026-11-06')
  session = execute(session, 'payment_review_013', 'button_2929').session
  assert.equal(settlements(session, 'inv013').paid, 12550)
  session = execute(session, 'invoice_draft', 'button_958').session
  session = execute(session, 'invoice_issue', 'button_969').session
  session = execute(session, 'payment_new_015', 'button_1769').session
  assert.equal(settlements(session, 'inv015').paid, 60000)
  assert.equal(settlements(session, 'inv013').paid, 12550)
  assert.equal(settlements(session, 'inv014').paid, 45000)
})

test('settlement input, balance, currency and archived-account guards refuse false success', () => {
  for (const value of ['0', '-1', '750.001', 'abc', '999999.00']) {
    const session = field(initial(), 'payment_create', 'input_1890', value)
    const result = execute(session, 'payment_create', 'button_1894')
    assert.equal(result.destination, 'payment_create')
    assert.equal(settlements(result.session, 'inv014').paid, 45000)
  }
  const session = initial()
  session.records.ledger.accounts.main!.archived = true
  const archived = field(session, 'payment_create', 'select_1892', 'Main account · GBP')
  assert.equal(execute(archived, 'payment_create', 'button_1894').session.records.business.error, 'account')
})

test('existing allocations keep canonical cash, overage respects movement capacity and unlink is scoped', () => {
  let session = execute(initial(), 'payment_link_confirm', 'button_1886').session
  const cash = session.records.movements['oak014-existing']
  assert.equal(settlements(session, 'inv014').due, 0)
  session = execute(session, 'invoice', 'business-allocation-allocation-oak014-existing', 'invoice_payment').session
  session = execute(session, 'invoice_payment', 'finance-unlink-invoice-payment').session
  assert.equal(settlements(session, 'inv014').due, 75000)
  assert.deepEqual(session.records.movements['oak014-existing'], cash)
  assert.equal(session.records.business.allocations['inv014-original']?.linked, true)
  session = execute(session, 'invoice_payment', 'finance-relink-invoice-payment').session
  assert.equal(settlements(session, 'inv014').due, 0)
  let other = field(initial(), 'payment_overage', 'input_3278', '500.00')
  other = execute(other, 'payment_overage', 'button_3280').session
  other = execute(other, 'payment_overage_review', 'button_3283').session
  assert.equal(settlements(other, 'inv014').due, 25000)
  assert.equal(other.records.business.allocations['allocation-oak014-overage']?.amount, 50000)
  assert.equal(other.records.movements['oak014-overage']?.amount, '800.00')
})

test('supplier payments derive all balances after unlink and retain separate existing/new identities', () => {
  let session = execute(initial(), 'supplier_payment', 'finance-unlink-supplier-payment').session
  session = field(session, 'supplier_pay_new', 'input_2060', '50.00')
  session = field(session, 'supplier_pay_new', 'input_2061', '2026-11-06')
  session = execute(session, 'supplier_pay_new', 'button_2064').session
  assert.match(view(session, 'supplier_pay_new_confirm'), /50.00 GBP/)
  session = execute(session, 'supplier_pay_new_confirm', 'button_3265').session
  assert.equal(settlements(session, 'sp224').due, 19000)
  assert.equal(session.records.movements['new-supplier_pay_new-1']?.amount, '-50.00')
  assert.match(view(session, 'supplier_power'), /190/)
  assert.match(view(session, 'payables'), /190/)
  assert.equal(session.state.supplier_224_paid, false)
  const before = Object.keys(session.records.movements).length
  session = execute(session, 'supplier_pay_confirm', 'button_2066').session
  assert.equal(settlements(session, 'sp224').due, 5000)
  assert.equal(Object.keys(session.records.movements).length, before)
})

test('partial credit, full credit and refunds preserve collectible/refundable balances and reasons', () => {
  let session = field(initial(), 'invoice_credit', 'input_1023', '100.00')
  session = field(session, 'invoice_credit', 'input_1024', 'Changed scope')
  session = execute(session, 'invoice_credit', 'button_1026').session
  assert.match(view(session, 'invoice_credit_review'), /100.00.*Changed scope/)
  session = execute(session, 'invoice_credit_review', 'button_1774').session
  assert.equal(settlements(session, 'inv014').due, 65000)
  assert.equal(settlements(session, 'inv014').refundable, 0)
  assert.equal(execute(session, 'customer_refund', 'button_2430').destination, 'customer_refund')
  session = execute(initial(), 'paid_invoice_credit', 'button_3292').session
  assert.equal(settlements(session, 'inv014').due, 0)
  assert.equal(settlements(session, 'inv014').refundable, 45000)
  session = field(session, 'customer_refund', 'input_2426', '125.00')
  session = field(session, 'customer_refund', 'input_2427', '2026-11-06')
  session = execute(session, 'customer_refund', 'button_2430').session
  assert.equal(settlements(session, 'inv014').refundable, 32500)
  assert.equal(session.records.movements['new-customer_refund-1']?.amount, '-125.00')
  assert.match(view(session, 'clients_customer'), /325/)
  assert.doesNotMatch(view(session, 'clients_customer'), /750.00 remaining/)
})

test('stale issue/save/cancel routes cannot rewrite paid lifecycle or create a paid cancellation', () => {
  let session = execute(initial(), 'invoice_issue', 'button_969').session
  session = execute(session, 'payment_new_015', 'button_1769').session
  const record = structuredClone(selectInvoice(session, 'inv015'))
  session = execute(session, 'invoice_issue', 'button_969').session
  session = execute(session, 'invoice_015_cancel', 'button_1864').session
  session = execute(session, 'invoice_new', 'button_942').session
  assert.deepEqual(selectInvoice(session, 'inv015'), record)
  assert.equal(resolveFinanceDestination('invoice_issued', session), 'invoice_015_paid')
  assert.equal(resolveFinanceDestination('invoice_015_cancel', session), 'invoice_015_paid')
})

test('local message approval retains exactly the reviewed values and one history entry', () => {
  let session = execute(initial(), 'invoice_issue', 'button_969').session
  session = field(session, 'agent_send', 'input_1715', 'Reviewed message')
  session = execute(session, 'agent_send', 'button_1717').session
  session = field(session, 'agent_send', 'input_1715', 'Later unsent text')
  session = execute(session, 'agent_send', 'button_1717').session
  assert.equal(session.records.business.deliveries['inv015-send']?.message, 'Reviewed message')
  assert.equal(selectInvoice(session, 'inv015').history.filter(item => item.startsWith('Reviewed locally')).length, 1)
  assert.match(view(session, 'agent_sent'), /Reviewed message/)
  assert.doesNotMatch(view(session, 'agent_sent'), /Later unsent text/)
  assert.equal(execute(initial(), 'invoice_delivery_uncertain', 'button_3159').destination, 'agent_send')
  session = field(session, 'agent_reminder', 'input_2459', 'Reminder retained')
  session = field(session, 'agent_reminder', 'textarea_2939', 'Please check this invoice.')
  session = execute(session, 'agent_reminder', 'button_2462').session
  assert.equal(session.records.business.deliveries['inv013-reminder']?.subject, 'Reminder retained')
})

test('supplier create, edit, cancel, defaults and merge commit explicit identities', () => {
  let session = execute(initial(), 'suppliers', 'button_7124').session
  assert.equal(businessFieldValues('supplier_new', session).input_1106, '')
  for (const [id, value] of [['input_1106', 'Paper House'], ['input_1107', 'GB123'],
    ['input_1108', 'accounts@paper.example'], ['input_1109', 'York']]) session = field(session, 'supplier_new', id!, value!)
  session = execute(session, 'supplier_new', 'button_1110').session
  assert.equal(selectSupplier(session, 'supplier-1')?.address, 'York')
  assert.match(view(session, 'suppliers'), /Paper House/)
  assert.match(view(session, 'supplier'), /GB123/)
  session = execute(session, 'supplier', 'button_1103').session
  session = field(session, 'supplier_new', 'input_1106', 'Discarded edit')
  session = execute(session, 'supplier_new', 'button_1111').session
  assert.equal(selectSupplier(session, 'supplier-1')?.name, 'Paper House')
  session = execute(session, 'supplier', 'business-supplier-defaults', 'supplier_defaults').session
  assert.equal(session.records.business.selectedSupplierId, 'supplier-1')
  session = field(session, 'supplier_defaults', 'select_1122', 'travel')
  session = execute(session, 'supplier_defaults', 'button_1126').session
  assert.equal(selectSupplier(session, 'supplier-1')?.category, 'Travel')
  assert.equal(selectSupplier(session, 'office')?.category, 'Office supplies')
  session = execute(session, 'supplier', 'button_1104').session
  session = execute(session, 'supplier_merge', 'button_1132').session
  session = execute(session, 'supplier_merge_confirm', 'button_1136').session
  assert.equal(session.records.business.suppliers['office-duplicate']?.mergedInto, 'office')
  assert.equal(selectSupplier(session, 'office-duplicate')?.id, 'office')
})

test('invoice filter and supplier picker apply their selected values to actual records', () => {
  let session = field(initial(), 'invoice_filters', 'select_925', 'EUR')
  session = execute(session, 'invoice_filters', 'button_926').session
  const projected = projectBusinessRecord(screens.invoices!, 'invoices', session)
  const result = presentFinanceList(projected, 'invoices', session, screens,
    { empty: 'No records', clear: 'Clear', count: String })
  assert.equal(result.pagination?.total, 0)
  session = field(session, 'supplier_picker', 'input_1113', 'no-such-supplier')
  assert.doesNotMatch(view(session, 'supplier_picker'), /business-pick-supplier-office/)
})

test('reallocation retains both IDs, validates its target, and cannot detach money already refunded', () => {
  let session = initial()
  const cash = structuredClone(session.records.movements['oak014'])
  assert.equal(reallocateBusinessPayment(session, 'inv014-original', 'inv013', '450.00')
    .records.business.error, 'settlement')
  session = reallocateBusinessPayment(session, 'inv014-original', 'inv013', '300.00')
  assert.equal(settlements(session, 'inv014').paid, 0)
  assert.equal(settlements(session, 'inv013').due, 0)
  assert.equal(session.records.business.allocations['inv014-original']?.movementId, 'oak014')
  assert.deepEqual(session.records.movements['oak014'], cash)
  const history = [...selectInvoice(session, 'inv013').history]
  session = reallocateBusinessPayment(session, 'inv014-original', 'inv013', '300.00')
  assert.deepEqual(selectInvoice(session, 'inv013').history, history)
  session = execute(initial(), 'paid_invoice_credit', 'button_3292').session
  session = execute(session, 'customer_refund', 'button_2430').session
  session = execute(session, 'invoice_payment', 'finance-unlink-invoice-payment').session
  assert.equal(session.records.business.allocations['inv014-original']?.linked, true)
})

test('invoice list returns retain the chosen page/size through the shared route controller', () => {
  const session = applyFinanceCommand(initial(), { screen: 'invoices', nodeId: 'business-invoice-inv015',
    businessListRoute: 'invoices?page=4&limit=1', actions: [{ type: 'navigation', targetRoute: 'invoice_draft' }] }).session
  assert.equal(execute(session, 'invoice_draft', 'button_6847').destination, 'invoices?page=4&limit=1')
})

test('invoice team recovery keeps its origin and never discards another record draft', () => {
  let session = field(initial(), 'invoice_new', 'input_930', 'Unsaved invoice')
  session.fields['receipt_review:input_286'] = 'Unrelated receipt edit'
  session = execute(session, 'invoice_new', 'business-team-switch', 'team_switch').session
  assert.equal(execute(session, 'team_switch', 'button_1746').destination, 'invoice_new')
  const discarded = execute(session, 'team_switch', 'button_1747').session
  assert.equal(discarded.fields['receipt_review:input_286'], 'Unrelated receipt edit')
  assert.equal(selectInvoiceEditor(discarded).draft.reference, 'INV-015')
  const saved = execute(session, 'team_switch', 'button_2412').session
  assert.equal(selectInvoice(saved, 'inv015').reference, 'Unsaved invoice')
})

test('credit correction can add a second reviewed credit and replay never doubles it', () => {
  let session = field(initial(), 'invoice_credit', 'input_1023', '100')
  session = execute(session, 'invoice_credit', 'button_1026').session
  session = execute(session, 'invoice_credit_review', 'button_1774').session
  session = execute(session, 'invoice_credit_review', 'button_1774').session
  assert.equal(settlements(session, 'inv014').credit, 10000)
  session = field(session, 'invoice_credit', 'input_1023', '200')
  session = execute(session, 'invoice_credit', 'button_1026').session
  session = execute(session, 'invoice_credit_review', 'button_1774').session
  assert.equal(settlements(session, 'inv014').credit, 30000)
})

test('retained variant payment requires its reviewed snapshot and retains cash once', () => {
  let session = execute(initial(), 'invoice_lines', 'button_2081').session
  session = execute(session, 'invoice_line_removed', 'button_3421').session
  session = execute(session, 'invoice_remainder_issue', 'button_3434').session
  session = execute(session, 'invoice_remainder_send', 'button_3443').session
  assert.match(view(session, 'invoice_remainder_issued'), /business-record-invoice-payment/)
  session = execute(session, 'invoice_remainder_payment', 'button_3452').session
  session = execute(session, 'invoice_remainder_payment_review', 'button_3454').session
  session = execute(session, 'invoice_remainder_payment_review', 'button_3454').session
  assert.equal(session.records.movements['variant-payment-1']?.amount, '60.00')
  assert.equal(settlements(session, 'inv015').due, 0)
  assert.equal(resolveFinanceDestination('invoice_design_issued', session), 'invoice_remainder_paid')
})

test('saved issuer inputs appear on document review and cancellation retains its reason', () => {
  let session = field(initial(), 'invoice_settings', 'input_2473', 'Saved legal name')
  session = field(session, 'invoice_settings', 'input_2478', 'BILL-')
  session = execute(session, 'invoice_settings', 'button_2482').session
  assert.match(view(session, 'invoice_preview'), /Saved legal name/)
  assert.equal(businessFieldValues('invoice_settings', session).input_2478, 'BILL-')
  session = execute(session, 'invoice_issue', 'button_969').session
  session = field(session, 'invoice_015_cancel', 'input_1863', 'Duplicate customer request')
  session = execute(session, 'invoice_015_cancel', 'button_1864').session
  assert.equal(selectInvoice(session, 'inv015').cancellationReason, 'Duplicate customer request')
  assert.match(view(session, 'invoice_015_cancelled'), /Duplicate customer request/)
})

test('saved numbering seeds the next draft and issuing snapshots the issuer exactly once', () => {
  let session = field(initial(), 'invoice_settings', 'input_2473', 'Original issuer')
  session = field(session, 'invoice_settings', 'input_2478', 'BILL-')
  session = field(session, 'invoice_settings', 'input_2479', '090')
  session = execute(session, 'invoice_settings', 'button_2482').session
  assert.equal(session.fields['invoice_settings:input_2479'], undefined)
  session = execute(session, 'invoices', 'button_6764').session
  assert.equal(selectInvoiceEditor(session).draft.reference, 'BILL-090')
  assert.equal(selectInvoice(session, 'inv015').reference, 'INV-015')
  session = execute(session, 'invoice_new', 'button_942').session
  session = execute(session, 'invoice_issue', 'button_969').session
  session = execute(session, 'invoice_issue', 'button_969').session
  assert.equal(session.records.business.settings.input_2479, '091')
  session = field(session, 'invoice_settings', 'input_2473', 'Later issuer')
  session = execute(session, 'invoice_settings', 'button_2482').session
  assert.equal(session.records.business.settings.input_2479, '091')
  assert.equal(session.fields['invoice_settings:input_2473'], undefined)
  assert.match(view(session, 'invoice_issued_preview'), /Original issuer/)
  assert.doesNotMatch(view(session, 'invoice_issued_preview'), /Later issuer/)
})

test('new invoice after deletion has a fresh editor boundary and retires old draft document aliases', () => {
  let session = execute(initial(), 'invoice_draft', 'finance-delete-draft-confirm', 'invoices').session
  assert.equal(resolveFinanceDestination('invoice_remainder_draft_pdf', session), 'invoices')
  assert.equal(resolveFinanceDestination('invoice_preview', session), 'invoices')
  assert.equal(resolveFinanceDestination('invoice_new', session), 'invoices')
  const entry = execute(session, 'invoices', 'button_6764')
  assert.equal(entry.destination, 'invoice_new')
  session = field(entry.session, 'invoice_new', 'input_930', 'INV-RECOVERED')
  session = execute(session, 'invoice_new', 'button_2075').session
  session = execute(session, 'invoice_lines', 'button_2091').session
  assert.equal(selectInvoice(session, invoiceEditorId(session)).reference, 'INV-RECOVERED')
  assert.equal(selectInvoice(session, invoiceEditorId(session)).deleted, false)
  assert.equal(selectInvoice(session, 'inv015').deleted, true)
  assert.match(view(session, 'invoices'), /INV-RECOVERED/)
})

test('deleting the supplier purchase keeps its separate credit document and refund cash', () => {
  const session = execute(initial(), 'receipt_delete', 'button_393').session
  const supplier = view(session, 'supplier')
  assert.doesNotMatch(supplier, /"id":"receipt-open:office"/)
  assert.match(supplier, /business-office-credit/)
  assert.equal(session.records.movements['office-refund']?.amount, '12.00')
})

test('remaining candidate cash gets a separate allocation after moving a partial allocation elsewhere', () => {
  let session = execute(initial(), 'payment_link_confirm', 'button_1886').session
  session = reallocateBusinessPayment(session, 'allocation-oak014-existing', 'inv013', '300.00')
  const count = Object.keys(session.records.movements).length
  session = execute(session, 'payment_pick', 'section_1881').session
  session = execute(session, 'payment_link_confirm', 'button_1886').session
  assert.equal(settlements(session, 'inv013').paid, 30000)
  assert.equal(settlements(session, 'inv014').paid, 90000)
  assert.equal(Object.keys(session.records.movements).length, count)
  assert.equal(Object.values(session.records.business.allocations)
    .filter(item => item.movementId === 'oak014-existing' && item.linked).length, 2)
})


test('supplier receipt doorways use committed currency and identity across other receipt selections', () => {
  let session = initial()
  session = editReceiptField(session, 'receipt_review', 'select_289', 'EUR — Euro')!
  session = execute(session, 'receipt_review', 'button_301').session
  session.records.receipts.selectedId = 'eurotrain'
  const supplier = view(session, 'supplier')
  assert.match(supplier, /€120.00/)
  assert.match(supplier, /receipt-open:office/)
  session = execute(session, 'supplier', 'receipt-open:office').session
  assert.equal(session.records.receipts.selectedId, 'office')
  session = execute(session, 'receipt_delete', 'button_393').session
  assert.doesNotMatch(view(session, 'supplier'), /"id":"receipt-open:office"/)
  assert.match(view(session, 'supplier'), /CN-1082/)
  assert.match(view(session, 'supplier_cafe'), /receipt-open:harbour/)
  session = execute(session, 'supplier_cafe', 'receipt-open:harbour').session
  assert.equal(session.records.receipts.selectedId, 'harbour')
})
