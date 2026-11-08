import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { editReceiptField, receiptDraftValues, receiptDirty } from '../src/components/features/finance/receipt-editor'
import { getReceipt, newManualReceipt, putReceipt, updateReceiptDomain } from '../src/components/features/finance/receipt-model'
import { emptySupplier, selectSupplier, updateBusiness } from '../src/components/features/finance/business-model'
import { presentFinanceList } from '../src/components/features/finance/finance-search'
import { businessFieldValues, setBusinessField } from '../src/components/features/finance/business-record'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { supplierDocuments, supplierDocumentTotals } from '../src/components/features/finance/supplier-joins'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json',
  import.meta.url), 'utf8')) as Record<string, MockScreen>
const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const execute = (session: FinanceSession, screen: string, nodeId: string, destination?: string) => {
  const view = projectFinanceRecords(screens[screen]!, screen, session)
  const actions = nodes(view.content).find(node => node.id === nodeId)?.interaction ?? []
  return applyFinanceCommand(session, { screen, nodeId, actions: destination
    ? [{ type: 'navigation', targetRoute: destination }] : actions })
}
const field = (session: FinanceSession, screen: string, id: string, value: string): FinanceSession =>
  editReceiptField(session, screen, id, value) ?? setBusinessField(session, screen, id, value)
    ?? { ...session, fields: { ...session.fields, [`${screen}:${id}`]: value } }
const picker = (session: FinanceSession, screen = 'receipt_review') =>
  execute(session, screen, 'supplier-choose', 'supplier_picker').session
const choose = (session: FinanceSession, id: string) => execute(session, 'supplier_picker', `business-pick-supplier-${id}`)

test('saved supplier IDs are independent of source spelling and mutable profile names', () => {
  let session = initial()
  assert.equal(getReceipt(session, 'office')!.values.supplierId, 'office')
  assert.equal(getReceipt(session, 'harbour')!.values.supplierId, 'cafe')
  const supplier = selectSupplier(session, 'office')!
  session = updateBusiness(session, { suppliers: { ...session.records.business.suppliers,
    office: { ...supplier, name: 'Renamed owner' } } })
  assert.equal(supplierDocuments(session, 'office')[0]?.id, 'office')
  assert.equal(getReceipt(session, 'office')!.values.supplier, 'OfficeLab')
  session = field(session, 'receipt_review', 'input_286', 'Different extracted name')
  assert.equal(receiptDraftValues('receipt_review', session).supplierId, '')
  assert.equal(getReceipt(session, 'office')!.values.supplierId, 'office')
})

test('picker carries receipt identity through create, validation, selection, cancel and commit', () => {
  let session = updateReceiptDomain(initial(), { selectedId: 'harbour' })
  session = picker(session, 'receipt_edit_ready')
  assert.deepEqual(session.records.business.supplierPicker, { receiptId: 'harbour', returnRoute: 'receipt_edit_ready' })
  session = execute(session, 'supplier_picker', 'button_1120').session
  let result = execute(session, 'supplier_new', 'button_1110')
  assert.equal(result.destination, 'supplier_new')
  session = field(result.session, 'supplier_new', 'input_1106', 'New owner')
  result = execute(session, 'supplier_new', 'button_1110')
  assert.equal(result.destination, 'receipt_edit_ready')
  assert.equal(receiptDraftValues('receipt_edit_ready', result.session).supplierId, 'supplier-1')
  assert.equal(getReceipt(result.session, 'harbour')!.values.supplierId, 'cafe')
  session = execute(result.session, 'receipt_edit_ready', 'button_388').session
  assert.equal(getReceipt(session, 'harbour')!.values.supplierId, 'cafe')
  session = choose(picker(session, 'receipt_edit_ready'), 'supplier-1').session
  assert.equal(receiptDirty(session, 'receipt_edit_ready'), true)
  session = execute(session, 'receipt_edit_ready', 'button_387').session
  assert.equal(getReceipt(session, 'harbour')!.values.supplierId, 'supplier-1')
  assert.equal(supplierDocuments(session, 'cafe').length, 0)
  assert.equal(supplierDocuments(session, 'supplier-1')[0]?.id, 'harbour')
  assert.equal(getReceipt(session, 'office')!.values.supplierId, 'office')
})

test('same-name supplier choices retain the selected ID and drafts survive picker Back', () => {
  let session = initial()
  session = updateBusiness(session, { suppliers: { ...session.records.business.suppliers,
    cafe: { ...selectSupplier(session, 'cafe')!, name: 'OfficeLab' } } })
  session = field(session, 'receipt_review', 'input_287', 'Unsaved reference')
  let result = choose(picker(session), 'cafe')
  assert.equal(receiptDraftValues('receipt_review', result.session).supplierId, 'cafe')
  assert.equal(receiptDraftValues('receipt_review', result.session).reference, 'Unsaved reference')
  session = picker(result.session)
  result = execute(session, 'supplier_picker', 'back', 'receipt_review')
  assert.equal(receiptDraftValues('receipt_review', result.session).supplierId, 'cafe')
  assert.equal(getReceipt(result.session, 'office')!.values.supplierId, 'office')
})

test('cold picker selection writes an explicit draft ID and cold merge confirmation requires review', () => {
  const chosen = choose(initial(), 'cafe')
  assert.equal(chosen.session.records.receipts.drafts.office!.values.supplierId, 'cafe')
  assert.equal(getReceipt(chosen.session, 'office')!.values.supplierId, 'office')
  const confirm = execute(initial(), 'supplier_merge_confirm', 'button_1136')
  assert.equal(confirm.destination, 'supplier_merge')
  assert.equal(confirm.session.records.business.suppliers['office-duplicate']!.mergedInto, undefined)
})

test('ordinary supplier paging deduplicates by stable ID without collapsing two identical names', () => {
  let session = initial()
  session = updateBusiness(session, { suppliers: { ...session.records.business.suppliers,
    'supplier-1': { ...emptySupplier('supplier-1'), name: 'Same name', email: 'first@example.com' },
    'supplier-2': { ...emptySupplier('supplier-2'), name: 'Same name', email: 'second@example.com' } } })
  session = { ...session, state: { ...session.state, finance_search_suppliers: 'Same name' } }
  const view = presentFinanceList(projectFinanceRecords(screens.suppliers!, 'suppliers', session),
    'suppliers', session, screens, { empty: 'No records', clear: 'Clear', count: String })
  assert.equal(view.pagination?.total, 2)
  const picker = JSON.stringify(projectFinanceRecords(screens.supplier_picker!, 'supplier_picker', session))
  assert.match(picker, /first@example.com/)
  assert.match(picker, /second@example.com/)
})

test('new receipts consume saved defaults while existing documents require an explicit use action', () => {
  let session = execute(initial(), 'supplier', 'business-supplier-defaults', 'supplier_defaults').session
  for (const [id, value] of [['select_1122', 'travel'], ['select_1123', 'EUR'], ['select_1124', 'Exempt']]) {
    session = field(session, 'supplier_defaults', id!, value!)
  }
  session = execute(session, 'supplier_defaults', 'button_1126').session
  assert.equal(selectSupplier(session, 'office')!.categoryId, 'travel')
  assert.equal(getReceipt(session, 'office')!.values.currency, 'GBP — British pound')
  session = choose(picker(session), 'office').session
  assert.equal(receiptDraftValues('receipt_review', session).category, 'Office supplies')
  session = execute(session, 'receipt_review', 'supplier-use-defaults').session
  assert.equal(receiptDraftValues('receipt_review', session).category, 'Travel')
  assert.equal(receiptDraftValues('receipt_review', session).currency.slice(0, 3), 'EUR')
  assert.equal(receiptDraftValues('receipt_review', session).taxTreatment, 'Exempt')
  const suggestion = nodes(projectFinanceRecords(screens.receipt_review!, 'receipt_review', session).content)
    .find(node => node.id === 'alert_280')!
  assert.deepEqual(suggestion.props!.textValues, { category: 'Travel' })
  session = execute(session, 'receipt_review', 'receipt-leave-discard', 'receipts').session
  session = execute(session, 'receipts', 'receipt-add-manual', 'receipt_manual').session
  session = choose(picker(session, 'receipt_manual'), 'office').session
  const values = receiptDraftValues('receipt_manual', session)
  assert.equal(values.supplierId, 'office')
  assert.equal(values.category, 'Travel')
  assert.equal(values.taxTreatment, 'Exempt')
  assert.equal(getReceipt(session, 'office')!.values.category, 'Office supplies')
  const uploaded = newManualReceipt('upload-file-1')
  session = updateReceiptDomain(putReceipt(session, uploaded), { selectedId: uploaded.id })
  session = choose(picker(session), 'office').session
  assert.equal(receiptDraftValues('receipt_review', session).supplierId, 'office')
  assert.equal(receiptDraftValues('receipt_review', session).category, 'Travel')
  assert.equal(receiptDraftValues('receipt_review', session).currency, 'EUR')
  assert.equal(receiptDraftValues('receipt_review', session).taxTreatment, 'Exempt')
  assert.equal(getReceipt(session, uploaded.id)!.values.supplierId, '')
  for (const record of [{ ...uploaded, revision: 1 }, { ...uploaded, status: 'Ready' as const }]) {
    session = updateReceiptDomain(putReceipt(session, record), { drafts: {} })
    session = choose(picker(session), 'office').session
    assert.equal(receiptDraftValues('receipt_review', session).supplierId, 'office')
    assert.equal(receiptDraftValues('receipt_review', session).category, 'Office supplies')
    assert.equal(receiptDraftValues('receipt_review', session).currency, 'GBP — British pound')
  }
})

test('archived default categories resolve through the existing settings replacement selector', () => {
  let session = initial()
  session = { ...session, records: { ...session.records, categories: session.records.categories.map(category =>
    category.id === 'office' ? { ...category, archived: true, replacementId: 'travel' } : category) } }
  assert.equal(businessFieldValues('supplier_defaults', session).select_1122, 'travel')
  const profile = nodes(projectFinanceRecords(screens.supplier!, 'supplier', session).content)
    .find(node => node.id === 'business-supplier-profile')!
  assert.equal((profile.props!.rows as { c0: string; c1: string }[])
    .find(row => row.c0 === 'Suggested category')?.c1, 'Travel')
  session = choose(picker(session, 'receipt_manual'), 'office').session
  assert.equal(receiptDraftValues('receipt_manual', session).category, 'Travel')
  assert.equal(getReceipt(session, 'office')!.values.category, 'Office supplies')
})

test('saved tax defaults seed new lines and invalid archived choices cannot become saved supplier defaults', () => {
  let session = initial()
  session = updateBusiness(session, { suppliers: { ...session.records.business.suppliers,
    office: { ...selectSupplier(session, 'office')!, tax: 'Exempt' } } })
  session = choose(picker(session, 'receipt_manual'), 'office').session
  session = field(session, 'receipt_manual', 'input_314', '12.00')
  session = execute(session, 'receipt_manual', 'button_320').session
  session = execute(session, 'receipt_lines', 'button_333').session
  assert.equal(session.records.receipts.lineEditors['manual-1']!.line.tax, 'Exempt')
  session = execute(session, 'supplier', 'business-supplier-defaults', 'supplier_defaults').session
  session = field(session, 'supplier_defaults', 'select_1122', 'missing')
  const result = execute(session, 'supplier_defaults', 'button_1126')
  assert.equal(result.destination, 'supplier_defaults')
  assert.equal(selectSupplier(result.session, 'office')!.categoryId, 'office')
})

test('merge chooses a retained ID, preserves source snapshots and resolves aliases idempotently', () => {
  let session = execute(initial(), 'supplier', 'button_1104', 'supplier_merge').session
  session = field(session, 'supplier_merge', 'select_1130', 'office-duplicate')
  session = execute(session, 'supplier_merge', 'button_1132').session
  session = execute(session, 'supplier_merge_confirm', 'button_1136').session
  assert.equal(session.records.business.suppliers.office!.mergedInto, 'office-duplicate')
  assert.equal(selectSupplier(session, 'office')!.id, 'office-duplicate')
  assert.equal(supplierDocuments(session, 'office-duplicate')[0]?.id, 'office')
  assert.equal(getReceipt(session, 'office')!.values.supplier, 'OfficeLab')
  assert.equal(getReceipt(session, 'office')!.values.supplierId, 'office')
  const saved = structuredClone(session.records)
  session = execute(session, 'supplier_merge_confirm', 'button_1136').session
  assert.deepEqual(session.records, saved)
  assert.equal(resolveFinanceDestination('supplier_merge', session), 'supplier')
  session = { ...session, state: { ...session.state, finance_search_suppliers: 'OfficeLab' },
    fields: { ...session.fields, 'supplier_picker:input_1113': 'OfficeLab' } }
  const list = presentFinanceList(projectFinanceRecords(screens.suppliers!, 'suppliers', session),
    'suppliers', session, screens, { empty: 'No records', clear: 'Clear', count: String })
  assert.equal(list.pagination?.total, 1)
  assert.match(JSON.stringify(list.screen), /business-supplier-office-duplicate/)
  const pickerView = JSON.stringify(projectFinanceRecords(screens.supplier_picker!, 'supplier_picker', session))
  assert.match(pickerView, /business-pick-supplier-office-duplicate/)
  assert.doesNotMatch(pickerView, /"id":"business-pick-supplier-office"/)
})

test('merge Cancel and Keep separate preserve owners and current default drafts are discarded on Back', () => {
  let session = execute(initial(), 'supplier', 'button_1104', 'supplier_merge').session
  session = execute(session, 'supplier_merge', 'button_1132').session
  session = execute(session, 'supplier_merge_confirm', 'button_1137').session
  assert.equal(session.records.business.suppliers['office-duplicate']!.mergedInto, undefined)
  session = execute(session, 'supplier', 'business-supplier-defaults', 'supplier_defaults').session
  session = field(session, 'supplier_defaults', 'select_1123', 'EUR')
  session = execute(session, 'supplier_defaults', 'back', 'supplier').session
  assert.equal(selectSupplier(session, 'office')!.currency, 'GBP')
})

test('supplier totals use committed canonical receipt, currency, duplicate and deletion decisions', () => {
  let session = initial()
  const original = getReceipt(session, 'office')!
  session = putReceipt(session, { ...original, values: { ...original.values, total: '150.00' } })
  assert.equal(supplierDocumentTotals(session, 'office').GBP, 13800)
  session = execute(session, 'duplicate_compare', 'button_477').session
  session = field(session, 'duplicate_compare', 'select_2386', 'Email copy')
  session = execute(session, 'duplicate_compare', 'button_477').session
  session = execute(session, 'duplicate_confirm', 'button_481').session
  assert.equal(supplierDocumentTotals(session, 'office').GBP, 10800)
  assert.equal(supplierDocuments(session, 'office')[0]?.id, 'office-email')
  session = updateReceiptDomain(session, { selectedId: 'office-email' })
  session = execute(session, 'receipt_delete', 'button_393').session
  assert.equal(getReceipt(session, 'harbour')!.status, 'Ready')
  assert.equal(supplierDocuments(session, 'cafe')[0]?.id, 'harbour')
  assert.equal(resolveFinanceDestination('receipt_ready', session), 'receipt_ready')
  assert.equal(supplierDocumentTotals(session, 'office').GBP, 13800)
})

test('unresolved supplier IDs cannot be committed and cancelling never modifies other receipt drafts', () => {
  let session = field(initial(), 'receipt_review', 'input_287', 'Office draft')
  session = updateReceiptDomain(session, { selectedId: 'harbour' })
  session = field(session, 'receipt_edit_ready', 'input_376', 'Harbour draft')
  const draft = session.records.receipts.drafts.harbour!
  session = updateReceiptDomain(session, { drafts: { ...session.records.receipts.drafts,
    harbour: { ...draft, values: { ...draft.values, supplierId: 'missing' } } } })
  let result = execute(session, 'receipt_edit_ready', 'button_387')
  assert.equal(result.destination, 'receipt_edit_ready')
  assert.equal(result.session.records.receipts.drafts.harbour!.errors.supplier, 'supplier')
  result = execute(result.session, 'receipt_edit_ready', 'button_388')
  assert.equal(result.session.records.receipts.drafts.office!.values.reference, 'Office draft')
})

test('document totals preserve credit direction and refuse unsafe aggregation of individually valid amounts', () => {
  let session = initial()
  const receipt = getReceipt(session, 'office')!
  session = putReceipt(session, { ...receipt, values: { ...receipt.values, type: 'Credit note' } })
  assert.equal(supplierDocumentTotals(session, 'office').GBP, -13200)
  session = putReceipt(session, { ...receipt, values: { ...receipt.values, type: 'Credit note', total: '90071992547409.90' } })
  assert.equal(supplierDocumentTotals(session, 'office').GBP, undefined)
  session = putReceipt(session, { ...receipt, values: { ...receipt.values, total: '90071992547409.00' } })
  const email = getReceipt(session, 'office-email')!
  session = putReceipt(session, { ...email, values: { ...email.values, total: '90071992547409.00' } })
  session = updateReceiptDomain(session, { duplicate: { ...session.records.receipts.duplicate, kind: 'separate' } })
  assert.equal(supplierDocumentTotals(session, 'office').GBP, undefined)
})
