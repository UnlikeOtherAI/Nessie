import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { lineTotals, validateInvoice, selectInvoiceEditor } from '../src/components/features/finance/business-model'
import { setInvoiceField } from '../src/components/features/finance/invoice-editor'
import { receiptLineTotals } from '../src/components/features/finance/receipt-model'
import { lineTaxMinor, invoiceTaxChoices } from '../src/components/features/finance/tax-treatment'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { emptyTaxDocument, taxDocumentIssues, taxDocumentConversionMinor } from '../src/components/features/finance/tax-document'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { editReceiptField, commitReceipt, receiptDirty, discardReceiptDraft } from '../src/components/features/finance/receipt-editor'
import { receiptTaxDocument } from '../src/components/features/finance/receipt-tax-document'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'invoices' })

test('explicit UK/Czech rates use the same exact tax arithmetic for invoice and receipt lines', () => {
  for (const [choice, expected] of [['5% VAT', 500], ['12% VAT', 1200], ['21% VAT', 2100],
    ['20% VAT', 2000], ['Zero rated', 0], ['Exempt', 0], ['Outside scope', 0], ['Reverse charge', 0]] as const) {
    const line = { id: 'one', description: 'Reviewed supply', quantity: '1', price: '100.00', tax: choice }
    assert.deepEqual(lineTotals(line), { net: 10000, tax: expected, total: 10000 + expected })
    assert.deepEqual(receiptLineTotals(line, 'GBP'), lineTotals(line))
    assert.equal(line.tax, choice)
  }
  const penny = { id: 'penny', description: 'Fractional supply', quantity: '0.5', price: '0.05', tax: '21% VAT' }
  assert.deepEqual(lineTotals(penny), { net: 3, tax: 1, total: 4 })
  assert.deepEqual(receiptLineTotals(penny, 'CZK'), lineTotals(penny))
  for (const invalid of ['NaN', 'Infinity', '-1%', '101%', 'arbitrary treatment']) {
    assert.equal(lineTaxMinor(10000, invalid), undefined)
  }
})

test('changing document currency never chooses a rate and unsafe aggregate invoice totals are refused', () => {
  let session = setInvoiceField(initial(), 'invoice_new', 'select_939', '5% VAT')!
  session = setInvoiceField(session, 'invoice_new', 'select_934', 'CZK')!
  assert.equal(selectInvoiceEditor(session).draft.lines[0]!.tax, '5% VAT')
  assert.equal(validateInvoice(selectInvoiceEditor(session).draft), undefined)
  const record = structuredClone(selectInvoiceEditor(session).draft)
  record.lines = ['first', 'second'].map(id => ({ id, description: id, quantity: '1',
    price: '45035996273704.96', tax: 'Exempt' }))
  assert.equal(validateInvoice(record), 'invoiceLine')
})

test('ordinary invoice, receipt and supplier fields advertise all deliberate treatments without mutating records', () => {
  const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
    'utf8')) as Record<string, MockScreen>
  const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
  const session = initial(), before = structuredClone(session)
  for (const [screen, id] of [['invoice_new', 'select_939'], ['invoice_lines', 'select_2087'],
    ['supplier_defaults', 'select_1124'], ['receipt_review', 'supplier-tax-treatment']]) {
    const projected = projectFinanceRecords(screens[screen!]!, screen!, session)
    const node = flatten(projected.content).find(node => node.id === id)!
    assert.ok(node)
    const options = node.props?.options as string[]
    for (const choice of invoiceTaxChoices) assert.ok(options.includes(choice), `${screen}/${choice}`)
  }
  assert.deepEqual(session, before)
})

test('foreign tax evidence requires a deliberate jurisdiction, dated rate and reviewed domestic amount', () => {
  const doc = emptyTaxDocument({ regime: 'standard', jurisdiction: 'CZ', sellerName: 'Seller s.r.o.',
    sellerAddress: 'Praha', sellerTaxId: 'CZ123', buyerName: 'Buyer Ltd', buyerAddress: 'London',
    supplyDate: '2026-11-02', taxPoint: '2026-11-03' })
  const context = { issueDate: '2026-11-04', currency: 'EUR', tax: '21.00' }
  assert.ok(taxDocumentIssues(doc, context)['tax-document-domesticTaxReviewed'])
  Object.assign(doc, { domesticTaxReviewed: 'true', domesticCurrency: 'CZK', domesticTax: '514.50',
    conversionDate: '2026-11-03', conversionRate: '24.5', conversionSource: 'Reviewed dated rate' })
  assert.equal(taxDocumentConversionMinor(doc, context), 51450)
  assert.deepEqual(taxDocumentIssues(doc, context), {})
  doc.domesticTax = '514.51'
  assert.ok(taxDocumentIssues(doc, context)['tax-document-conversionReason'])
  doc.conversionReason = 'Sum of individually rounded source lines'
  assert.deepEqual(taxDocumentIssues(doc, context), {})
  for (const invalid of ['0', 'NaN', 'Infinity', '24.5000000000001']) {
    assert.ok(taxDocumentIssues({ ...doc, conversionRate: invalid }, context)['tax-document-conversionRate'])
  }
  assert.ok(taxDocumentIssues({ ...doc, supplyDate: '2026-02-30' }, context)['tax-document-supplyDate'])
  assert.ok(taxDocumentIssues({ ...doc, taxPeriod: '2026-13' }, context)['tax-document-taxPeriod'])
  assert.deepEqual(taxDocumentIssues({ ...doc, domesticTaxReviewed: 'false' }, { ...context, tax: '0.00' }), {})
})

test('invoice party/date decisions survive preview, save and issue without following later company preferences', () => {
  let session = initial()
  for (const [id, value] of Object.entries({ 'tax-document-regime': 'standard', 'tax-document-jurisdiction': 'GB',
    'tax-document-sellerName': 'Reviewed Seller Ltd', 'tax-document-buyerAddress': '20 Client Street',
    'tax-document-supplyDate': '2026-11-02', 'tax-document-taxPoint': '2026-11-03',
    'tax-document-receivedDate': '2026-11-05', 'tax-document-taxPeriod': '2026-11' })) {
    session = setInvoiceField(session, 'invoice_new', id, value)!
  }
  const run = (screen: string, nodeId: string, destination: string) => {
    const result = applyFinanceCommand(session, { screen, nodeId, actions: [{ type: 'navigation', targetRoute: destination }] })
    session = result.session
    return result
  }
  run('invoice_new', 'button_943', 'invoice_preview')
  const preview = structuredClone(selectInvoiceEditor(session).preview)
  session = setInvoiceField(session, 'invoice_new', 'tax-document-buyerAddress', 'Later draft address')!
  assert.deepEqual(selectInvoiceEditor(session).preview, preview)
  const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
    'utf8')) as Record<string, MockScreen>
  const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
  const previewRows = flatten(projectFinanceRecords(screens.invoice_preview!, 'invoice_preview', session).content)
    .find(node => node.id === 'tax-document-saved-facts')?.props?.rows as Record<string, string>[]
  assert.equal(previewRows.find(row => row.labelKey === 'taxDocuments.buyerAddress')?.value, '20 Client Street')
  assert.equal(run('invoice_new', 'button_942', 'invoice_draft').destination, 'invoice_draft')
  session.records.business.settings.input_2473 = 'Changed preference'
  assert.equal(run('invoice_issue', 'button_969', 'invoice_issued').destination, 'invoice_issued')
  const saved = session.records.business.invoices.inv015
  assert.equal(saved.document?.buyerAddress, 'Later draft address')
  assert.equal(saved.document?.supplyDate, '2026-11-02')
  assert.equal(saved.document?.taxPoint, '2026-11-03')
  assert.equal(saved.issuer.input_2473, 'Reviewed Seller Ltd')
})

test('receipt document drafts retain their owner, preserve original facts and participate in Save/Discard', () => {
  let session = initial()
  const edit = (id: string, value: string) => { session = editReceiptField(session, 'receipt_manual', id, value)! }
  for (const [id, value] of Object.entries({ input_307: 'Seller', input_308: 'CREDIT-ONE', input_312: '100.00',
    input_313: '20.00', input_314: '120.00', select_306: 'Credit note', 'tax-document-regime': 'other',
    'tax-document-jurisdiction': 'GB', 'tax-document-originalReceiptId': 'office' })) edit(id, value)
  assert.equal(receiptDirty(session, 'receipt_manual'), true)
  const reviewed = structuredClone(receiptTaxDocument(session, 'receipt_manual'))
  edit('input_316', 'Reviewed credit')
  assert.deepEqual(receiptTaxDocument(session, 'receipt_manual'), reviewed)
  const result = commitReceipt(session, 'receipt_manual', true)
  assert.equal(result.ok, true)
  session = result.session
  const saved = Object.values(session.records.receipts.byId).find(item => item.values.reference === 'CREDIT-ONE')!
  assert.equal(saved.document?.originalReference, 'OL-1082')
  assert.equal(saved.document?.originalDocument?.total, '120.00')
  session.records.receipts.byId.office!.values.total = '999.00'
  assert.equal(saved.document?.originalDocument?.total, '120.00')
  session.records.receipts.selectedId = saved.id
  session = editReceiptField(session, 'receipt_edit_ready', 'tax-document-sellerAddress', 'Unsaved address')!
  assert.equal(receiptDirty(session, 'receipt_edit_ready'), true)
  session = discardReceiptDraft(session, saved.id)
  assert.equal(session.records.receipts.byId[saved.id]?.document?.sellerAddress, reviewed.sellerAddress)
  assert.equal(receiptDirty(session, 'receipt_edit_ready'), false)
  assert.notEqual(saved.id, 'office')
})

test('a selected full VAT receipt needs its original net and tax amounts before review', () => {
  let session = initial()
  for (const [id, value] of Object.entries({ 'tax-document-regime': 'standard', 'tax-document-jurisdiction': 'GB',
    'tax-document-sellerTaxId': 'GB123', 'tax-document-supplyDate': '2026-11-02',
    'tax-document-taxPoint': '2026-11-02', input_291: '' })) {
    session = editReceiptField(session, 'receipt_review', id, value)!
  }
  const result = commitReceipt(session, 'receipt_review', true)
  assert.equal(result.ok, false)
  assert.equal(result.session.records.receipts.drafts.office?.errors.net, 'amount')
  assert.equal(result.session.records.receipts.byId.office?.document, undefined)
})


test('known domestic tax denominations are enforced even when the document already uses that currency', () => {
  for (const [jurisdiction, currency, wrong] of [['GB', 'GBP', 'EUR'], ['CZ', 'CZK', 'GBP']]) {
    const doc = emptyTaxDocument({ regime: 'other', jurisdiction, sellerName: 'Reviewed seller',
      domesticTaxReviewed: 'true', domesticCurrency: wrong, domesticTax: '20.00',
      conversionRate: '1', conversionDate: '2026-11-03', conversionSource: 'Reviewed source' })
    const context = { issueDate: '2026-11-04', currency, tax: '20.00' }
    assert.equal(taxDocumentIssues(doc, context)['tax-document-domesticCurrency'], 'taxDocuments.currencyError')
    assert.deepEqual(taxDocumentIssues({ ...doc, domesticCurrency: currency }, context), {})
  }
})

test('invoice readback exposes unit prices and distinct zero-tax treatments in the shared line table', () => {
  const session = initial()
  session.records.business.invoices.inv014.lines.push({ id: 'exempt', description: 'Exempt item', quantity: '2',
    price: '25.00', tax: 'Exempt' }, { id: 'zero', description: 'Zero item', quantity: '1', price: '25.00', tax: 'Zero rated' })
  const source = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
    'utf8')) as Record<string, MockScreen>
  const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
  const table = flatten(projectFinanceRecords(source.invoice!, 'invoice', session).content)
    .find(node => node.id === 'business-invoice-lines')!
  const rows = table.props!.rows as { c4: string; c5: MockNode[] }[]
  assert.equal(rows[0]!.c4, '£1,000.00')
  assert.equal(rows[1]!.c5[0]!.props!.textKey, 'taxTreatments.exempt')
  assert.equal(rows[2]!.c5[0]!.props!.textKey, 'taxTreatments.zero')
})
