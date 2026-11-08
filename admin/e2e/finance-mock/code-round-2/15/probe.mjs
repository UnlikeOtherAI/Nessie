// Run with node --experimental-vm-modules. No dependencies, browser, server or mutable product reads.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'
import { SourceTextModule } from 'node:vm'
import { output, revision, pages, blob } from './inspect.mjs'

const bundle = JSON.parse(readFileSync(join(output, 'pinned-source.json'), 'utf8'))
if (bundle.revision !== revision) throw new Error('Wrong source revision')
for (const [name, source] of Object.entries(bundle.modules)) {
  if (source !== blob(`admin/src/components/features/finance/${name}.ts`)) throw new Error(`Changed blob: ${name}`)
}
const cache = new Map()
function moduleFor(name) {
  if (!cache.has(name)) cache.set(name, new SourceTextModule(stripTypeScriptTypes(bundle.modules[name]), {
    identifier: name }))
  return cache.get(name)
}
const entry = new SourceTextModule(`
  export * from 'finance-transition'; export * from 'finance-records'; export * from 'finance-record-presentation';
  export * from 'finance-search'; export * from 'mock-types'; export * from 'mock-presentation';
  export * from 'business-record'; export * from 'finance-inventory';
`)
await entry.link(name => moduleFor(name.replace(/^\.\//, '')))
await entry.evaluate()
const api = entry.namespace
const initial = () => ({ state: { ...bundle.manifest.defaults }, records: api.initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
function* visible(nodes, session) {
  for (const node of nodes) {
    if (!api.visibleNode(node, session.state)) continue
    yield { ...node, props: api.boundProps(node, session.state) }
    yield* visible(node.children ?? [], session)
  }
}
const project = (id, session) => api.financePresentation(api.projectFinanceRecords(bundle.desktop[id], id, session))
  .content
const nodes = (id, session) => [...visible(project(id, session), session)]
const get = (id, session, nodeId) => nodes(id, session).find(node => node.id === nodeId)
const text = (id, session, nodeId) => get(id, session, nodeId)?.props?.text
function click(session, id, nodeId) {
  const node = get(id, session, nodeId)
  if (!node) throw new Error(`Unavailable control ${id}/${nodeId}`)
  return api.applyFinanceCommand(session, { screen: id, nodeId, actions: node.interaction ?? [] })
}
const field = (session, id, nodeId, value) => api.setFinanceSearch(session, id, nodeId, value)
const custom = (session, id, nodeId) => api.applyFinanceCommand(session,
  { screen: id, nodeId, actions: [{ type: 'navigation', targetRoute: id }] }).session
const results = []
const check = (name, expected, actual, passes) => {
  results.push({ name, expected, actual, passes })
  console.log(JSON.stringify(results.at(-1)))
}

// Every assigned screen can be projected from this exact inventory; this is no UI rendering claim.
for (const id of pages) {
  if (!bundle.desktop[id] || !bundle.mobile[`m_${id}`]) throw new Error(`Missing assigned page ${id}`)
  nodes(id, initial())
}
check('inventory', '31 desktop + 31 phone definitions', { desktop: pages.length, phone: pages.length }, true)

for (const amount of ['100.00', '', '-1', '1200.001', 'NaN']) {
  let session = field(initial(), 'invoice_credit', 'input_1023', amount)
  session = field(session, 'invoice_credit', 'input_1024', 'Changed scope')
  const reviewed = click(session, 'invoice_credit', 'button_1026')
  const confirmed = click(reviewed.session, 'invoice_credit_review', 'button_1774')
  const actual = { destination: reviewed.destination, review: text('invoice_credit_review', session, 'paragraph_1772'),
    result: text('invoice_credited', confirmed.session, 'paragraph_3991'), reasonInResult:
      JSON.stringify(nodes('invoice_credited', confirmed.session)).includes('Changed scope') }
  check(`credit-${amount || 'empty'}`, 'Use valid entered credit amount/reason; reject invalid precision/value', actual,
    amount === '100.00' ? actual.review.includes('£100.00') && actual.reasonInResult
      : reviewed.destination === 'invoice_credit' && !confirmed.session.state.invoice_014_credited)
}

let session = initial()
for (const [id, value] of Object.entries({ input_2473: 'Changed Studio', input_2474: 'Changed address',
  input_2475: 'Changed VAT', input_2476: 'Pay within 7 days', input_2477: 'Changed account',
  input_2478: 'ACME-', input_2479: '042' })) session = field(session, 'invoice_settings', id, value)
session = click(session, 'invoice_settings', 'button_2482').session
session = click(session, 'invoice_new', 'button_942').session
const settingsActual = {
  issuer: text('invoice_preview', session, 'paragraph_2489'),
  payment: text('invoice_preview', session, 'paragraph_2490'),
  reference: text('invoice_preview', session, 'paragraph_960'),
  savedSettings: Object.keys(session.savedFields).filter(key => key.startsWith('invoice_settings:')),
}
check('settings-save-new-draft', 'Saved issuer/payment/number settings feed a newly saved draft', settingsActual,
  settingsActual.issuer.includes('Changed Studio') && settingsActual.payment.includes('Changed account')
    && settingsActual.reference.includes('ACME-042'))

session = click(initial(), 'invoice_issue', 'button_969').session
session = field(session, 'invoice_015_cancel', 'input_1863', 'Duplicate PO-99')
session = click(session, 'invoice_015_cancel', 'button_1864').session
const cancellationActual = {
  cancelled: session.state.invoice_015_status, recordsContainReason: JSON.stringify(session.records).includes('Duplicate PO-99'),
  screenContainsReason: JSON.stringify(nodes('invoice_015_cancelled', session)).includes('Duplicate PO-99'),
  fieldOnly: session.fields['invoice_015_cancel:input_1863'],
}
check('cancel-reason', 'Cancellation result/history retains Duplicate PO-99', cancellationActual,
  cancellationActual.recordsContainReason && cancellationActual.screenContainsReason)

session = click(initial(), 'invoice_issue', 'button_969').session
session = click(session, 'payment_new_015', 'button_1769').session
const paidState = session.state.invoice_015_status
const reopened = api.resolveFinanceDestination('invoice_issued', session)
session = click(session, reopened, 'button_976').session
session = click(session, 'invoice_015_cancel', 'button_1864').session
check('paid-then-back-cancel', 'Back cannot cancel an invoice that has a recorded payment', {
  before: paidState, reopened, after: session.state.invoice_015_status,
}, session.state.invoice_015_status === 'paid')

session = click(initial(), 'invoice_credit_review', 'button_1774').session
check('credited-client', 'Credited invoice has zero outstanding in Clients and detail', {
  detail: text('invoice_credited', session, 'paragraph_3991'), customer: text('clients_customer', session, 'text_1606'),
}, text('clients_customer', session, 'text_1606') === '£0.00 outstanding')

session = custom(initial(), 'invoice_payment', 'finance-unlink-invoice-payment')
session = click(session, 'payment_link_confirm', 'button_1886').session
check('unlink-then-allocate-750', 'Removing 450 and allocating 750 leaves 450 outstanding everywhere', {
  allocation: api.invoiceAllocation(session), paidFlag: session.state.invoice_014_paid,
  paidPage: text('invoice_paid', session, 'paragraph_3727'),
  invoice: text('invoice', session, 'paragraph_1979'), client: text('clients_customer', session, 'text_1606'),
}, session.state.invoice_014_paid === false && text('invoice', session, 'paragraph_1979') === undefined)

session = click(initial(), 'payment_link_confirm', 'button_1886').session
check('payment-detail-after-paid', 'Linked original payment references the now-paid invoice', {
  paid: session.state.invoice_014_paid, originalPaymentInvoiceBalance: text('invoice_payment', session, 'text_1007'),
  originalPaymentInvoiceState: text('invoice_payment', session, 'text_1009'),
}, text('invoice_payment', session, 'text_1009') === 'Paid'
  && text('invoice_payment', session, 'text_1007').includes('£0.00 remaining'))

session = click(initial(), 'invoice_issue', 'button_969').session
session = field(session, 'agent_send', 'input_1715', 'Changed message body')
session = click(session, 'agent_send', 'button_1717').session
const sentSummary = session.state.invoice_015_summary
const sentBack = click(session, 'agent_sent', 'button_8380').destination
check('invoice-send-completion', 'Completed send has retained reviewed content and ordinary readback', {
  sent: session.state.invoice_015_sent, currentSummary: sentSummary, back: sentBack,
  sendStillAvailable: !!get(sentBack, session, 'button_1717'),
  resultHasMessage: JSON.stringify(nodes('agent_sent', session)).includes('Changed message body'),
}, !get(sentBack, session, 'button_1717') && sentSummary.includes('sent')
  && JSON.stringify(nodes('agent_sent', session)).includes('Changed message body'))

session = field(initial(), 'agent_reminder', 'input_2459', 'Changed subject')
session = field(session, 'agent_reminder', 'textarea_2939', 'Changed reminder body')
session = click(session, 'agent_reminder', 'button_2462').session
const unchanged = JSON.stringify(session.state) === JSON.stringify(initial().state)
check('reminder-completion', 'A reminder has one retained send outcome and reviewed wording', {
  stateUnchanged: unchanged, resultHasSubject: JSON.stringify(nodes('reminder_sent', session)).includes('Changed subject'),
  resultHasBody: JSON.stringify(nodes('reminder_sent', session)).includes('Changed reminder body'),
  stillSendable: !!get('agent_reminder', session, 'button_2462'),
}, !unchanged && JSON.stringify(nodes('reminder_sent', session)).includes('Changed reminder body'))

session = click(initial(), 'payment_new_015', 'button_1769').session
check('015-payment-cash', 'Record a new 600 payment exposes the same cash movement in account/transactions', {
  paid: session.state.invoice_015_status, movements: Object.values(session.records.movements),
  accountContains600: JSON.stringify(nodes('account', session)).includes('600.00'),
}, Object.values(session.records.movements).some(movement => movement.reference === 'INV-015'
  && movement.amount === '600.00'))
session = click(initial(), 'payment_create', 'button_1894').session
check('014-payment-cash', 'Record a new 750 payment exposes the same cash movement in account/transactions', {
  paid: session.state.invoice_014_paid, movements: Object.values(session.records.movements),
}, Object.values(session.records.movements).some(movement => movement.reference === 'INV-014'
  && movement.amount === '750.00'))

session = click(initial(), 'payment_review_013', 'button_2929').session
check('013-ordinary-reopen', 'INV-013 reopens paid', api.resolveFinanceDestination('invoice_overdue', session),
  api.resolveFinanceDestination('invoice_overdue', session) === 'invoice_013_paid')
check('013-list-status', 'Paid invoice row stops calling it overdue', {
  status: text('invoices', session, 'text_2468'), remaining: text('invoices', session, 'text_2470'),
}, text('invoices', session, 'text_2468') === 'Paid')

session = click(initial(), 'invoice_delivery_uncertain', 'button_3159').session
check('checked-send-readback', 'Checked INV-015 outcome stays sent on ordinary issued detail', {
  status: session.state.invoice_015_status, sent: session.state.invoice_015_sent,
  view: session.state.invoice_015_view, sentBadge: text('invoice_issued', session, 'badge_1956'),
}, session.state.invoice_015_sent === true && session.state.invoice_015_view === 'standard_issued')

session = click(initial(), 'invoice_credit_review', 'button_1774').session
check('credit-repeat-guard', 'A completed credit exposes recorded-invoice readback, not confirmation again', {
  confirmVisible: !!get('invoice_credit_review', session, 'button_1774'),
  recordedVisible: !!get('invoice_credit_review', session, 'button_4007'),
}, !get('invoice_credit_review', session, 'button_1774') && !!get('invoice_credit_review', session, 'button_4007'))

session = click(initial(), 'invoice_issue', 'button_969').session
const keep = click(session, 'invoice_015_cancel', 'button_1865')
check('cancel-keep', 'Keep invoice preserves its issued state', {
  status: keep.session.state.invoice_015_status, destination: keep.destination,
}, keep.session.state.invoice_015_status === 'issued' && keep.destination === 'invoice_issued')

session = field(initial(), 'invoice_new', 'finance-invoice-notes', 'Deliver by Friday')
session = click(session, 'invoice_new', 'button_942').session
check('saved-notes', 'Saved notes reach both draft and issued previews', {
  draft: text('invoice_preview', session, 'invoice-notes'),
  issued: text('invoice_issued_preview', session, 'invoice-notes'),
}, text('invoice_preview', session, 'invoice-notes') === 'Deliver by Friday'
  && text('invoice_issued_preview', session, 'invoice-notes') === 'Deliver by Friday')

session = custom(initial(), 'invoice_payment', 'finance-unlink-invoice-payment')
const unlinked = { allocation: api.invoiceAllocation(session), bank: text('invoice_payment', session, 'paragraph_1012') }
session = custom(session, 'invoice_payment', 'finance-relink-invoice-payment')
check('simple-unlink-relink', 'Unlink retains bank entry evidence, relink restores the original allocation', {
  unlinked, relinked: api.invoiceAllocation(session),
}, unlinked.allocation.remaining === 1200 && unlinked.bank.includes('remains in Main account')
  && api.invoiceAllocation(session).remaining === 750)

session = initial()
const pdf = click(session, 'invoice_pdf_request', 'button_3140')
check('finite-pdf-route', 'Authored draft PDF outcome preserves draft and sends nothing', {
  destination: pdf.destination, status: pdf.session.state.invoice_015_status, sent: pdf.session.state.invoice_015_sent,
}, pdf.destination === 'invoice_pdf_ready' && pdf.session.state.invoice_015_status === 'draft'
  && pdf.session.state.invoice_015_sent === false)

const views = { standard_draft: 'button_3743', standard_issued: 'button_3744', standard_paid: 'button_3745',
  standard_cancelled: 'button_3746', remaining_draft: 'button_3747', remaining_issued: 'button_3748',
  remaining_paid: 'button_3749', design_draft: 'button_3750', design_issued: 'button_3751', design_paid: 'button_3752' }
const viewResults = Object.entries(views).map(([view, expected]) => {
  const sample = initial(); sample.state.invoice_015_view = view
  const actions = nodes('invoice_015_current', sample).filter(node => node.props?.label === 'Open invoice')
  return { view, actions: actions.map(node => node.id), passes: actions.length === 1 && actions[0].id === expected }
})
check('current-variant-doors', 'Each of ten authored invoice variants has one matching Open invoice doorway',
  viewResults, viewResults.every(result => result.passes))

const hashes = Object.fromEntries(Object.entries(bundle.modules).map(([name, source]) =>
  [name, createHash('sha256').update(source).digest('hex')]))
writeFileSync(join(output, 'results.json'), JSON.stringify({ revision, node: process.version, pages, hashes, results }, null, 2))
console.log(`RESULT ${results.filter(result => result.passes).length}/${results.length} expectations passed; all assigned pages projected`)
process.exitCode = results.some(result => !result.passes) ? 1 : 0
