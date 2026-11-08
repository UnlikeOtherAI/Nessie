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
