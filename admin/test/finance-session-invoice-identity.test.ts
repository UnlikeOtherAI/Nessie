import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { setBusinessField } from '../src/components/features/finance/business-record'
import { findInvoice, invoiceEditorId, selectInvoiceEditor, settlements } from '../src/components/features/finance/business-model'
import { invoiceForScreen, invoiceNavigationPath, withInvoiceRoute } from '../src/components/features/finance/invoice-identity'
import { financeTaskRouteState, readFinanceTaskOrigin } from '../src/components/features/finance/finance-task-navigation'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'invoices' })
const run = (session: FinanceSession, screen: string, nodeId: string, destination?: string) =>
  applyFinanceCommand(session, { screen, nodeId, actions: destination
    ? [{ type: 'navigation', targetRoute: destination }] : [] })
const field = (session: FinanceSession, screen: string, id: string, value: string) =>
  setBusinessField(session, screen, id, value)!
const create = (session: FinanceSession) => run(withInvoiceRoute(session), 'invoices', 'button_6764', 'invoice_new').session
const issue = (session: FinanceSession) => run(run(session, 'invoice_new', 'button_942').session,
  'invoice_issue', 'button_969').session

test('preview Back returns to its addressed editor with unsaved header and lines', () => {
  let session = create(initial())
  const id = invoiceEditorId(session)
  session = field(session, 'invoice_new', 'input_930', 'UNSAVED-PREVIEW')
  session = field(session, 'invoice_new', 'finance-invoice-notes', 'Retain this note')
  session = field(session, 'invoice_new', 'input_937', '123.45')
  const draft = structuredClone(selectInvoiceEditor(session).draft)
  const preview = run(session, 'invoice_new', 'button_943', 'invoice_preview')
  const back = run(preview.session, 'invoice_preview', 'preview-back', 'invoice_draft')
  assert.equal(back.destination, 'invoice_new')
  assert.equal(invoiceEditorId(back.session), id)
  assert.deepEqual(selectInvoiceEditor(back.session).draft, draft)
  assert.notEqual(findInvoice(back.session, id)?.reference, draft.reference)
  session = run(back.session, 'invoice_new', 'button_942').session
  assert.equal(selectInvoiceEditor(session).previewOrigin, undefined)
  assert.equal(run(session, 'invoice_preview', 'preview-back', 'invoice_draft').destination, 'invoice_draft')
  session = run(back.session, 'invoice_new', 'finance-discard-invoice').session
  assert.equal(selectInvoiceEditor(session).previewOrigin, undefined)
})

test('repeated New creates retained independent invoices; issue, edit, preview and reopen preserve identity', () => {
  let session = create(initial()), first = invoiceEditorId(session)
  session = field(session, 'invoice_new', 'input_930', 'JOB-A')
  session = field(session, 'invoice_new', 'finance-invoice-notes', 'First job')
  session = issue(session)
  const original = structuredClone(findInvoice(session, first))
  session = create(session)
  const second = invoiceEditorId(session)
  assert.notEqual(first, second)
  session = field(session, 'invoice_new', 'input_930', 'JOB-B')
  session = field(session, 'invoice_new', 'input_937', '100.00')
  session = run(session, 'invoice_new', 'button_943', 'invoice_preview').session
  assert.equal(selectInvoiceEditor(session).preview?.reference, 'JOB-B')
  assert.equal(findInvoice(session, second)?.reference, 'INV-016')
  session = run(session, 'invoice_new', 'button_942').session
  session = withInvoiceRoute(session, first)
  assert.deepEqual(findInvoice(session, first), original)
  assert.equal(resolveFinanceDestination('invoice_new', session), 'invoice_issued')
  session = withInvoiceRoute(session, second)
  assert.equal(selectInvoiceEditor(session).draft.lines[0]?.price, '100.00')
  session = issue(session)
  assert.equal(findInvoice(session, second)?.reference, 'JOB-B')
  assert.equal(findInvoice(session, second)?.status, 'issued')
  assert.deepEqual(findInvoice(session, first), original)
  assert.equal(Object.keys(session.records.business.invoices).length, 6)
})

test('duplicate references reject Save and Issue with a recoverable draft, including case and spaces', () => {
  let session = create(initial())
  const id = invoiceEditorId(session)
  session = field(session, 'invoice_new', 'input_930', ' inv-014 ')
  let result = run(session, 'invoice_new', 'button_942')
  assert.equal(result.session.records.business.error, 'invoiceReferenceClash')
  assert.equal(selectInvoiceEditor(result.session).draft.reference, ' inv-014 ')
  assert.equal(findInvoice(result.session, id)?.status, 'draft')
  session = field(result.session, 'invoice_new', 'input_930', 'JOB-UNIQUE')
  session = run(session, 'invoice_new', 'button_942').session
  // A retained document can take the number between Save and Issue.
  session = { ...session, records: { ...session.records, business: { ...session.records.business,
    invoices: { ...session.records.business.invoices,
      inv013: { ...session.records.business.invoices.inv013, reference: 'JOB-UNIQUE' } } } } }
  result = run(session, 'invoice_issue', 'button_969')
  assert.equal(result.session.records.business.error, 'invoiceReferenceClash')
  assert.equal(findInvoice(result.session, id)?.status, 'draft')
  session = field(result.session, 'invoice_new', 'input_930', 'JOB-RECOVERED')
  assert.equal(findInvoice(issue(session), id)?.status, 'issued')
})

test('discard, deletion, restoration and abandoned draft reopening affect only their addressed invoice', () => {
  let session = create(initial()), first = invoiceEditorId(session)
  session = field(session, 'invoice_new', 'finance-invoice-notes', 'Unsaved A')
  session = create(session)
  const second = invoiceEditorId(session)
  session = field(session, 'invoice_new', 'finance-invoice-notes', 'Unsaved B')
  session = run(session, 'invoice_new', 'finance-discard-invoice').session
  assert.equal(selectInvoiceEditor(session).draft.notes, '')
  session = run(session, 'invoice_draft', 'finance-delete-draft-confirm', 'invoices').session
  assert.equal(findInvoice(session, second)?.deleted, true)
  session = withInvoiceRoute(session, first)
  assert.equal(selectInvoiceEditor(session).draft.notes, 'Unsaved A')
  assert.equal(findInvoice(session, first)?.deleted, false)
  session = run(withInvoiceRoute(session, second), 'invoices', 'finance-restore-draft', 'invoice_draft').session
  assert.equal(findInvoice(session, second)?.deleted, false)
})

test('entered payments and partial paid credits/refunds stay on the exact invoice and keep credit separate from cash', () => {
  let session = issue(create(initial())), first = invoiceEditorId(session)
  session = issue(create(session))
  const second = invoiceEditorId(session)
  session = field(session, 'payment_new_015', 'input_1765', '600.00')
  session = run(session, 'payment_new_015', 'button_1769', 'invoice_issued').session
  const cash = structuredClone(session.records.movements)
  assert.equal(settlements(session, second).paid, 60000)
  assert.equal(settlements(session, first).paid, 0)
  session = field(session, 'invoice_credit', 'input_1023', '100.00')
  session = field(session, 'invoice_credit', 'input_1024', 'Unused service')
  session = run(session, 'invoice_credit', 'button_1026', 'invoice_credit_review').session
  const review = session
  session = run(session, 'invoice_credit_review', 'button_1774', 'invoice').session
  assert.equal(settlements(session, second).credit, 10000)
  assert.equal(settlements(session, second).refundable, 10000)
  assert.equal(settlements(session, first).credit, 0)
  assert.deepEqual(session.records.movements, cash)
  session = run(session, 'invoice_credit_review', 'button_1774', 'invoice').session
  assert.equal(settlements(session, second).credit, 10000)
  const cross = run(withInvoiceRoute(review, first), 'invoice_credit_review', 'button_1774', 'invoice').session
  assert.equal(settlements(cross, first).credit, 0)
  session = field(session, 'customer_refund', 'input_2426', '100.00')
  session = run(session, 'customer_refund', 'button_2430', 'customer_refund_done').session
  assert.equal(settlements(session, second).refunded, 10000)
  assert.equal(settlements(session, second).refundable, 0)
})

test('addresses and dialog origins retain invoice identity; absent, unknown, prototype and retired identities are safe', () => {
  const session = create(initial()), id = invoiceEditorId(session)
  assert.equal(invoiceNavigationPath('/finance/invoice_issue', session), '/finance/invoice_issue?invoice=' + id)
  const state = financeTaskRouteState('invoice_issue', { screenId: 'invoice_draft', invoiceId: id,
    epoch: session.epoch, generation: 'team-a' })
  assert.equal(readFinanceTaskOrigin(state, session.epoch, 'team-a')?.invoiceId, id)
  assert.equal(readFinanceTaskOrigin(state, session.epoch + 1, 'team-a'), undefined)
  assert.equal(readFinanceTaskOrigin(state, session.epoch, 'team-b'), undefined)
  assert.equal(invoiceForScreen('invoice_new', withInvoiceRoute(session)), 'inv015')
  for (const unknown of ['inv-missing', '__proto__', 'constructor']) {
    const scoped = withInvoiceRoute(session, unknown)
    assert.equal(findInvoice(scoped, unknown), undefined)
    assert.equal(resolveFinanceDestination('invoice_new', scoped), 'invoices')
    assert.equal(run(scoped, 'invoice_new', 'button_942').destination, 'invoices')
    assert.deepEqual(run(scoped, 'invoice_new', 'button_942').session.records.business.invoices,
      scoped.records.business.invoices)
  }
})

test('issue, PDF and credit presentation read the addressed document after later drafts exist', () => {
  let session = create(initial())
  session = field(session, 'invoice_new', 'input_930', 'CLIENT-FIRST')
  session = issue(session)
  const first = invoiceEditorId(session)
  session = create(session)
  session = field(session, 'invoice_new', 'input_930', 'CLIENT-SECOND')
  session = issue(session)
  session = withInvoiceRoute(session, first)
  const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json',
    import.meta.url), 'utf8')) as Record<string, MockScreen>
  const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
  for (const screen of ['invoice_issue', 'invoice_pdf_request', 'invoice_credit']) {
    const projected = projectFinanceRecords(screens[screen]!, screen, session)
    const heading = flatten(projected.content).find(node => node.component === 'heading' && node.props?.level === 1)
    assert.equal((heading?.props?.textValues as Record<string, unknown>)?.invoice, 'CLIENT-FIRST', screen)
  }
  const deleted = run(create(session), 'invoice_draft', 'finance-delete-draft-confirm', 'invoices').session
  const deletedId = invoiceEditorId(deleted)
  const restored = run(withInvoiceRoute(deleted), 'invoices', 'finance-restore-draft',
    `invoice_draft?invoice=${deletedId}`).session
  assert.equal(invoiceEditorId(restored), deletedId)
  assert.equal(findInvoice(restored, deletedId)?.deleted, false)
  assert.equal(findInvoice(restored, first)?.reference, 'CLIENT-FIRST')
})

test('an untouched credit amount uses the addressed invoice remaining total', () => {
  let session = create(initial())
  session = field(session, 'invoice_new', 'input_937', '100.00')
  session = issue(session)
  const result = run(session, 'invoice_credit', 'button_1026', 'invoice_credit_review')
  assert.equal(result.destination, 'invoice_credit_review')
  assert.equal(result.session.records.business.creditDraft?.amount, 18000)
  assert.equal(result.session.records.business.creditDraft?.invoiceId, invoiceEditorId(session))
})
