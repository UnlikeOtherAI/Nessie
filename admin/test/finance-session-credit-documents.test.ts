import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { setBusinessField } from '../src/components/features/finance/business-record'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import { commitCreditDocument, invoiceCredits, invoiceCreditMinor,
  prepareCreditDocument } from '../src/components/features/finance/credit-documents'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { invoiceDeliveryFieldErrors } from '../src/components/features/finance/invoice-delivery-presentation'
import { invoiceTotals } from '../src/components/features/finance/business-model'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'invoices' })
const field = (session: FinanceSession, id: string, value: string) =>
  setBusinessField(session, 'invoice_credit', id, value) ?? setFinanceSearch(session, 'invoice_credit', id, value)
const command = (session: FinanceSession, screen: string, nodeId: string, destination: string) =>
  applyFinanceCommand(session, { screen, nodeId, actions: [{ type: 'navigation', targetRoute: destination }] })
const review = (session: FinanceSession) => command(session, 'invoice_credit', 'button_1026', 'invoice_credit_review')
const confirm = (session: FinanceSession) => command(session, 'invoice_credit_review', 'button_1774', 'invoice')
const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])

test('successive numbered credits retain signed reviewed facts and original snapshots without changing cash', () => {
  let session = initial()
  const original = structuredClone(session.records.business.invoices.inv014)
  const cash = structuredClone(session.records.movements)
  for (const [id, value] of Object.entries({ input_1023: '120.00', input_1024: 'Returned service',
    'credit-reference': 'COR-001', 'credit-date': '2026-11-08', 'credit-tax-reviewed': 'true',
    'credit-net': '100.00', 'credit-tax': '20.00', 'credit-source': 'office' })) session = field(session, id, value)
  const pending = review(session)
  assert.equal(pending.destination, 'invoice_credit_review')
  session = confirm(pending.session).session
  const first = structuredClone(invoiceCredits(session, 'inv014')[0]!)
  assert.equal(first.reference, 'COR-001')
  assert.deepEqual([first.netMinor, first.taxMinor, first.totalMinor], [-10000, -2000, -12000])
  assert.equal(first.taxReview, 'reviewed')
  assert.deepEqual(first.original, original)
  assert.deepEqual(first.source, { receiptId: 'office', revision: 0, sourceId: 'office-original' })
  assert.deepEqual(confirm(session).session.records.business.credits, session.records.business.credits)
  for (const [id, value] of Object.entries({ input_1023: '60.00', input_1024: 'Later reduction' })) {
    session = field(session, id, value)
  }
  session = confirm(review(session).session).session
  const docs = invoiceCredits(session, 'inv014')
  assert.equal(docs.length, 2)
  assert.equal(docs[1]!.reference, 'CN-002')
  assert.equal(docs[1]!.taxReview, 'pending')
  assert.equal(docs[1]!.netMinor, undefined)
  assert.equal(invoiceCreditMinor(session, 'inv014'), 18000)
  assert.deepEqual(docs[0], first)
  assert.deepEqual(session.records.movements, cash)
  assert.equal(invoiceTotals(session.records.business.invoices.inv014).total, invoiceTotals(original).total)
  assert.deepEqual(session.records.business.invoices.inv014.lines, original.lines)
  const nodes = flatten(projectFinanceRecords(screens.invoice_history!, 'invoice_history', session).content)
  for (const doc of docs) assert.ok(nodes.some(node => node.id === `credit-document-${doc.id}`))
  const reopened = flatten(projectFinanceRecords(screens.invoice_credit!, 'invoice_credit', session).content)
  assert.ok(reopened.some(node => node.id === 'button_1026'), 'a partial credit retains the next review doorway')
  const doorway = flatten(projectFinanceRecords(screens.invoice_cancel!, 'invoice_cancel', session).content)
  assert.ok(doorway.some(node => node.id === 'button_1020'), 'the invoice retains its next credit doorway')
  const invoiceView = flatten(projectFinanceRecords(screens.invoice!, 'invoice', session).content)
  assert.ok(invoiceView.some(node => node.id === 'business-credit-entry'), 'a partly credited invoice keeps its doorway')
})

test('invalid references, dates, reviewed breakdowns and stale supporting sources remain recoverable', () => {
  for (const [fields, expected] of [
    [{ 'credit-reference': ' INV-014 ' }, 'credit-reference'],
    [{ 'credit-date': '2026-10-31' }, 'credit-date'],
    [{ 'credit-tax-reviewed': 'true', 'credit-net': '100', 'credit-tax': '19' }, 'credit-tax'],
    [{ 'credit-source': 'missing' }, 'credit-source'],
  ] as const) {
    let session = field(initial(), 'input_1023', '120.00')
    for (const [id, value] of Object.entries(fields)) session = field(session, id, value)
    const result = review(session)
    assert.equal(result.destination, 'invoice_credit')
    assert.equal(result.session.records.business.error, 'creditDocument')
    assert.ok(invoiceDeliveryFieldErrors('invoice_credit', result.session)[expected])
    assert.deepEqual(result.session.records.business.credits, {})
  }
  let session = field(field(initial(), 'input_1023', '120.00'), 'credit-source', 'office')
  session = review(session).session
  session.records.receipts.byId.office!.revision++
  const refused = confirm(session)
  assert.equal(refused.destination, 'invoice_credit')
  assert.deepEqual(refused.session.records.business.credits, {})
})

test('credit cancellation and changed original facts cannot commit a document or alter another invoice', () => {
  let session = field(initial(), 'input_1023', '120.00')
  session = review(session).session
  const returned = command(session, 'invoice_credit_review', 'cancel-credit', 'invoice_credit')
  assert.deepEqual(returned.session.records.business.creditDraft, session.records.business.creditDraft)
  const cancelled = command(returned.session, 'invoice_credit', 'cancel-credit', 'invoice_cancel')
  assert.equal(cancelled.session.records.business.creditDraft, undefined)
  assert.deepEqual(cancelled.session.records.business.credits, {})
  const draft = session.records.business.creditDraft!
  session.records.business.invoices.inv014.lines[0]!.price = '999.00'
  const refused = commitCreditDocument(session, draft)
  assert.equal(refused.records.business.error, 'creditDocument')
  assert.deepEqual(refused.records.business.credits, {})
  const forged = prepareCreditDocument(initial(), initial().records.business.invoices.inv014, 12000, 'Reason')
  forged.document.totalMinor = -1
  assert.deepEqual(commitCreditDocument(initial(), forged).records.business.credits, {})
})

test('mixed-rate credits retain original line identities and reject reallocation beyond each original', () => {
  let session = initial()
  session.records.business.invoices.inv014.lines.push({ id: 'books', description: 'Books', quantity: '1',
    price: '50.00', tax: 'Zero rated' })
  const values = { input_1023: '170.00', input_1024: 'Two returned items', 'credit-tax-reviewed': 'true',
    'credit-net': '100.00', 'credit-tax': '20.00', 'credit-net:books': '50.00', 'credit-tax:books': '0.00' }
  for (const [id, value] of Object.entries(values)) session = field(session, id, value)
  const prepared = review(session)
  assert.equal(prepared.destination, 'invoice_credit_review')
  session = confirm(prepared.session).session
  const first = invoiceCredits(session, 'inv014')[0]!
  assert.deepEqual(first.lines, [{ originalLineId: 'design', netMinor: -10000, taxMinor: -2000 },
    { originalLineId: 'books', netMinor: -5000, taxMinor: 0 }])
  assert.deepEqual([first.netMinor, first.taxMinor, first.totalMinor], [-15000, -2000, -17000])
  for (const [id, value] of Object.entries({ ...values, input_1023: '1.00', 'credit-net': '0.00',
    'credit-tax': '0.00', 'credit-net:books': '1.00' })) session = field(session, id, value)
  const refused = review(session)
  assert.equal(refused.destination, 'invoice_credit')
  assert.ok(invoiceDeliveryFieldErrors('invoice_credit', refused.session)['credit-net:books'])
  assert.equal(invoiceCredits(refused.session, 'inv014').length, 1)
  const nodes = flatten(projectFinanceRecords(screens.invoice_history!, 'invoice_history', session).content)
  assert.ok(nodes.some(node => node.id === `${first.id}-line-books`))
})

test('credit tax review has its own dated conversion and retained parties independent of the invoice', () => {
  let session = initial()
  session.records.business.invoices.inv014.currency = 'EUR'
  const values = { input_1023: '120.00', input_1024: 'Returned service', 'credit-tax-reviewed': 'true',
    'credit-net': '100.00', 'credit-tax': '20.00', 'tax-document-regime': 'standard',
    'tax-document-jurisdiction': 'CZ', 'tax-document-sellerName': 'Correction Seller s.r.o.',
    'tax-document-sellerAddress': 'Praha 1', 'tax-document-sellerTaxId': 'CZ12345678',
    'tax-document-buyerAddress': 'London', 'tax-document-supplyDate': '2026-11-02',
    'tax-document-taxPoint': '2026-11-03' }
  for (const [id, value] of Object.entries(values)) session = field(session, id, value)
  let result = review(session)
  assert.equal(result.destination, 'invoice_credit')
  assert.ok(invoiceDeliveryFieldErrors('invoice_credit', result.session)['tax-document-domesticTaxReviewed'])
  session = result.session
  for (const [id, value] of Object.entries({ 'tax-document-domesticTaxReviewed': 'true',
    'tax-document-domesticCurrency': 'CZK', 'tax-document-domesticTax': '490.00',
    'tax-document-conversionRate': '24.5', 'tax-document-conversionDate': '2026-11-03',
    'tax-document-conversionSource': 'Reviewed correction rate' })) session = field(session, id, value)
  result = review(session)
  assert.equal(result.destination, 'invoice_credit_review')
  const original = structuredClone(session.records.business.invoices.inv014)
  session = confirm(result.session).session
  const doc = invoiceCredits(session, 'inv014')[0]!
  assert.equal(doc.document?.domesticTax, '490.00')
  assert.equal(doc.document?.sellerName, 'Correction Seller s.r.o.')
  assert.equal(doc.document?.originalReference, original.reference)
  assert.deepEqual(doc.original, original)
  assert.equal(session.records.business.invoices.inv014.document, undefined)
  session = field(session, 'tax-document-sellerName', 'Later draft')
  assert.equal(invoiceCredits(session, 'inv014')[0]!.document?.sellerName, 'Correction Seller s.r.o.')
})


test('explicit credited quantities retain fractional returns and reject cumulative over-return without inferring allowances', () => {
  let session = initial()
  Object.assign(session.records.business.invoices.inv014.lines[0]!, { quantity: '4', price: '100.00' })
  for (const [id, value] of Object.entries({ input_1023: '180.00', input_1024: 'Returned goods',
    'credit-tax-reviewed': 'true', 'credit-net': '150.00', 'credit-tax': '30.00',
    'credit-quantity:design': '1.5' })) session = field(session, id, value)
  session = confirm(review(session).session).session
  assert.equal(invoiceCredits(session, 'inv014')[0]!.lines![0]!.creditedQuantity, '1.5')
  assert.equal(invoiceCredits(session, 'inv014')[0]!.original.lines[0]!.quantity, '4')
  for (const quantity of ['0', '-1', '2.5001', '0.00001', 'invalid']) {
    let attempt = session
    for (const [id, value] of Object.entries({ input_1023: '1.00', input_1024: 'Another return',
      'credit-tax-reviewed': 'true', 'credit-net': '1.00', 'credit-tax': '0.00',
      'credit-quantity:design': quantity })) attempt = field(attempt, id, value)
    const refused = review(attempt)
    assert.equal(refused.destination, 'invoice_credit')
    assert.ok(invoiceDeliveryFieldErrors('invoice_credit', refused.session)['credit-quantity:design'])
    assert.equal(invoiceCredits(refused.session, 'inv014').length, 1)
  }
  for (const [id, value] of Object.entries({ input_1023: '12.00', input_1024: 'Price allowance',
    'credit-tax-reviewed': 'true', 'credit-net': '10.00', 'credit-tax': '2.00' })) session = field(session, id, value)
  session = confirm(review(session).session).session
  assert.equal(invoiceCredits(session, 'inv014')[1]!.lines![0]!.creditedQuantity, undefined)
})
