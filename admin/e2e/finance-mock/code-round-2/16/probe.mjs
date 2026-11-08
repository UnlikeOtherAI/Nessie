// Read-only audit of immutable Finance source. No product modules or dependencies are borrowed.
import { execFileSync } from 'node:child_process'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { posix } from 'node:path'

const sourceRepo = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const artifactDir = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/code-round-2/16-payments-credits-refunds'
const prefix = 'admin/src/components/features/finance/'
const sources = new Map()
const read = path => {
  if (!sources.has(path)) sources.set(path, execFileSync('git', ['-C', sourceRepo, 'show', `${revision}:${path}`],
    { encoding: 'utf8', maxBuffer: 50_000_000 }))
  return sources.get(path)
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('finance-pin:')) return { url: specifier, shortCircuit: true }
    if (!context.parentURL?.startsWith('finance-pin:')) return next(specifier, context)
    if (!specifier.startsWith('.')) throw new Error(`Unexpected external dependency: ${specifier}`)
    let path = posix.normalize(posix.join(posix.dirname(context.parentURL.slice(12)), specifier))
    if (!posix.extname(path)) path += '.ts'
    return { url: `finance-pin:${path}`, shortCircuit: true }
  },
  load(url, context, next) {
    if (!url.startsWith('finance-pin:')) return next(url, context)
    const path = url.slice(12)
    return { format: 'module', shortCircuit: true, source: path.endsWith('.json')
      ? `export default ${read(path)}` : stripTypeScriptTypes(read(path), { mode: 'strip' }) }
  },
})
const { applyFinanceCommand, resolveFinanceDestination } = await import(`finance-pin:${prefix}finance-transition.ts`)
const { initialFinanceRecords } = await import(`finance-pin:${prefix}finance-records.ts`)
const { projectFinanceRecords } = await import(`finance-pin:${prefix}finance-record-presentation.ts`)
const { financePresentation } = await import(`finance-pin:${prefix}mock-presentation.ts`)
const { financeInventory } = await import(`finance-pin:${prefix}finance-inventory.ts`)
const { setFinanceSearch, presentFinanceList } = await import(`finance-pin:${prefix}finance-search.ts`)
const { financeRecordNodes, financeNodeText } = await import(`finance-pin:${prefix}finance-collections.ts`)
const { visibleNode, boundProps } = await import(`finance-pin:${prefix}mock-types.ts`)
const { invoiceAllocation } = await import(`finance-pin:${prefix}business-record.ts`)
const desktop = JSON.parse(read(`${prefix}data/desktop.json`))
const mobile = JSON.parse(read(`${prefix}data/mobile.json`))
const manifest = JSON.parse(read(`${prefix}data/manifest.json`))
const fresh = () => ({ state: { ...manifest.defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const nodes = (ns, state, includeHidden = false) => ns.flatMap(n =>
  !includeHidden && !visibleNode(n, state) ? [] : [n, ...nodes(n.children ?? [], state, includeHidden)])
const view = (screen, session, phone = false) => {
  const inventory = financeInventory(desktop, phone ? mobile : undefined)
  const raw = inventory[`${phone ? 'm_' : ''}${screen}`]
  return projectFinanceRecords(raw, screen, session)
}
const shown = (screen, session, phone = false) => nodes(financePresentation(view(screen, session, phone)).content,
  session.state)
const press = (session, screen, nodeId) => {
  const node = shown(screen, session).find(n => n.id === nodeId)
  if (!node) throw new Error(`Control not visible: ${screen}:${nodeId}`)
  return applyFinanceCommand(session, { screen, nodeId, actions: node.interaction ?? [] })
}
const fill = (session, screen, edits) => Object.entries(edits).reduce((s, [id, value]) =>
  setFinanceSearch(s, screen, id, value), session)
const props = (screen, session, id) => {
  const n = shown(screen, session).find(n => n.id === id)
  return n && boundProps(n, session.state)
}
const list = (screen, session) => {
  const projected = view(screen, session)
  const result = presentFinanceList(projected, screen, session, desktop,
    { empty: 'Empty', clear: 'Clear', count: String }, 0, 100).screen
  return financeRecordNodes(result, session.state).map(n => ({ id: n.id,
    text: financeNodeText(n, session.state), actions: n.interaction }))
}
const results = []
const record = (id, expected, actual) => results.push({ id, expected, actual })

for (const [screen, edits, submit, outcome, outcomeNode] of [
  ['payment_create', { input_1890: '12.34', input_1891: '2027-02-03' }, 'button_1894', 'invoice_paid', 'paragraph_3727'],
  ['payment_new_015', { input_1765: '12.34', input_1766: '2027-02-03' }, 'button_1769', 'invoice_015_paid', 'paragraph_1770'],
  ['customer_refund', { input_2426: '12.34', input_2427: '2027-02-03' }, 'button_2430', 'customer_refund_done', 'paragraph_2431'],
]) {
  const edited = fill(fresh(), screen, edits)
  const transition = press(edited, screen, submit)
  record(`ignored-fields-${screen}`, 'Accepted amount/date govern local result or are rejected before success', {
    edits, destination: transition.destination, output: props(outcome, transition.session, outcomeNode),
    fields: transition.session.fields, movements: transition.session.records.movements,
  })
}
let s = fill(fresh(), 'payment_new_013', { input_2770: '12.34', input_2771: '2027-02-03' })
let a = press(s, 'payment_new_013', 'button_2774')
let b = press(a.session, a.destination, 'button_2929')
record('ignored-fields-013', 'Review and movement consume amount/date', {
  review: props(a.destination, a.session, 'paragraph_2927'), movement: b.session.records.movements.oak013,
  reopened: resolveFinanceDestination('invoice_overdue', b.session),
})
for (const amount of ['', 'abc', '-1.00', '0.00', '750.001', '800.00']) {
  const res = press(fill(fresh(), 'payment_create', { input_1890: amount, input_1891: '' }), 'payment_create', 'button_1894')
  record(`invalid-payment-${amount || 'empty'}`, 'Invalid input prevents success; 800 enters allocation/recovery', {
    amount, destination: res.destination, paid: res.session.state.invoice_014_paid,
  })
}
s = fill(fresh(), 'payment_overage', { input_3278: '700.00' })
a = press(s, 'payment_overage', 'button_3280')
b = press(a.session, a.destination, 'button_3283')
record('ignored-overage', '800 receipt with 700 applied, 100 unallocated and invoice 50 remaining', {
  review: props(a.destination, a.session, 'table_3281'), output: props(b.destination, b.session, 'paragraph_3284'),
  allocation: invoiceAllocation(b.session), movements: b.session.records.movements,
})
a = press(b.session, b.destination, 'button_12187')
record('overage-back-after-done', 'Completed allocation reopens as completed/read-only', {
  destination: a.destination, confirmVisible: shown(a.destination, a.session).some(n => n.id === 'button_3283'),
})
s = fill(fresh(), 'expense_correction', { input_3227: '2027-02-03', input_3228: '90.00', input_3229: 'Exact probe reason' })
a = press(s, 'expense_correction', 'button_3231')
b = press(a.session, a.destination, 'button_3234')
record('correction-no-record', 'Dated +30 correction with reason, local history/report/ledger readback', {
  review: props(a.destination, a.session, 'table_3232'), output: props(b.destination, b.session, 'paragraph_3235'),
  stateChanged: JSON.stringify(s.state) !== JSON.stringify(b.session.state),
  recordsChanged: JSON.stringify(s.records) !== JSON.stringify(b.session.records),
  ledger: list('transactions', b.session).map(row => row.text),
})
a = press(b.session, b.destination, 'button_12000')
record('correction-back-after-done', 'Completed correction remains visible and cannot be recommitted', {
  destination: a.destination, confirmVisible: shown(a.destination, a.session).some(n => n.id === 'button_3234'),
})
s = fresh()
a = press(s, 'payment_link_013', 'button_3276')
record('existing-013-adds-movement', 'Link existing cash entry by identity without a new movement; candidate ceases being unallocated', {
  before: s.records.movements, after: a.session.records.movements,
  candidateAfterLink: props('payment_pick_013', a.session, 'text_3269'),
  linkStillAvailable: shown('payment_link_013', a.session).some(n => n.id === 'button_3276'),
  ledger: list('transactions', a.session).filter(row => row.text.includes('INV-013')),
})
for (const [screen, id] of [['payment_create', 'button_1894'], ['payment_new_015', 'button_1769'],
  ['customer_refund', 'button_2430'], ['paid_refund_new', 'button_3306']]) {
  const res = press(fresh(), screen, id)
  record(`no-new-cash-${screen}`, 'Promised new cash movement appears once in Transactions and Main account', {
    destination: res.destination, movements: res.session.records.movements,
    transactionIds: list('transactions', res.session).map(row => row.id),
  })
}
s = press(fresh(), 'payment_link_confirm', 'button_1886').session
record('paid-original-detail-stale', 'Original payment refers to Paid invoice with zero remaining', {
  invoicePaid: s.state.invoice_014_paid, paymentSummary: props('invoice_payment', s, 'text_1007'),
  paymentStatus: props('invoice_payment', s, 'text_1009'),
})
s = applyFinanceCommand(s, { screen: 'invoice_payment', nodeId: 'finance-unlink-invoice-payment',
  actions: [{ type: 'navigation', targetRoute: 'invoice_payment' }] }).session
record('unlink-then-payment', 'Payment entry uses actual remaining 450 after unlinking original 450', {
  allocation: invoiceAllocation(s), formBalance: props('payment_new', s, 'paragraph_1870'),
  createDefault: props('payment_create', s, 'input_1890'),
})
a = press(s, 'payment_create', 'button_1894')
record('unlink-repay-inconsistent', 'Paid flag agrees with local remaining amount', {
  paid: a.session.state.invoice_014_paid, allocation: invoiceAllocation(a.session),
  summary: a.session.state.invoice_014_summary,
})
s = press(fresh(), 'invoice_credit_review', 'button_1774').session
record('credited-customer-balance', 'Full credit leaves zero outstanding on customer record', {
  credited: s.state.invoice_014_credited, invoiceSummary: s.state.invoice_014_summary,
  clientOutstanding: props('clients_customer', s, 'text_1606'),
})
s = press(fresh(), 'payment_review_013', 'button_2929').session
record('new-013-report-balance', 'New 4 November GBP 300 receipt is reflected in 1-4 November income and account balance', {
  movement: s.records.movements.oak013, reportIncome: props('report_income', s, 'stat_1333'),
  accountBalance: props('account', s, 'stat_737'),
})
s = press(fresh(), 'account_archive_confirm', 'button_2310').session
a = press(s, 'payment_review_013', 'button_2929')
record('archived-payment-account', 'Archived Main account refuses new incoming entries or offers an active replacement', {
  archived: a.session.state.main_archived, movement: a.session.records.movements.oak013,
  newPaymentSelector: props('payment_new_013', a.session, 'select_2772'),
})
s = press(fresh(), 'payment_link_confirm', 'button_1886').session
record('existing-014-retains-unallocated-candidate', 'Linked bank candidate is the same inspectable account movement and is no longer unallocated', {
  candidate: props('payment_pick', s, 'text_1877'),
  accountRows: list('account', s).filter(row => row.text.includes('Oak')),
  linkStillAvailable: shown('payment_link_confirm', s).some(n => n.id === 'button_1886'),
})
s = press(fresh(), 'refund', 'button_704').session
record('supported-supplier-link', 'Link state persists, repeat commit retires and source remains accessible', {
  linked: s.state.supplier_refund_linked, creditAction: props('credit_note', s, 'button_523'),
  commitVisible: shown('refund', s).some(n => n.id === 'button_704'),
  sourceAction: props('credit_note', s, 'button_524'),
  addedMovements: Object.keys(s.records.movements).length,
})
s = press(fresh(), 'payment_create', 'button_1894').session
s = press(s, 'paid_invoice_credit', 'button_3292').session
a = press(s, 'paid_refund_new', 'button_3306')
record('supported-credit-refund-guards', 'Credit/refund completion persists and hides all repeat decisions', {
  credited: a.session.state.invoice_014_credited, refunded: a.session.state.invoice_014_refunded,
  repeatCredit: shown('paid_invoice_credit', a.session).some(n => n.id === 'button_3292'),
  repeatNewRefund: shown('paid_refund_new', a.session).some(n => n.id === 'button_3306'),
  repeatLinkRefund: shown('paid_refund_link', a.session).some(n => n.id === 'button_3304'),
  candidateVisible: shown('paid_refund_pick', a.session).some(n => n.id === 'section_3301'),
  refundOnInvoice: shown('invoice', a.session).some(n => ['button_3959', 'button_3960'].includes(n.id)),
})
s = fill(fresh(), 'payment_new_013', { input_2770: '12.34', input_2771: '2027-02-03' })
a = press(s, 'payment_new_013', 'button_10533')
record('supported-editor-back', 'Back cancels mutation and retains only a local uncommitted draft', {
  destination: a.destination, stateEqual: JSON.stringify(s.state) === JSON.stringify(a.session.state),
  recordsEqual: JSON.stringify(s.records) === JSON.stringify(a.session.records), fields: a.session.fields,
})

const graph = new Map()
for (const [id, raw] of Object.entries(desktop)) {
  if (id.startsWith('review_') && id !== 'review_queue') continue
  const all = nodes([...financePresentation(raw).content, ...raw.context], {}, true)
  const edges = all.flatMap(n => [...(n.interaction ?? []).filter(x => x.type === 'navigation').map(x => x.targetRoute),
    ...(n.component === 'tab_bar' ? (n.props.tabs ?? []).map(x => x.route) : []),
    ...(n.component === 'nav' ? (n.props.items ?? []).map(x => x.route) : [])]).filter(Boolean)
  graph.set(id, edges)
}
const seen = new Set(), queue = ['overview', 'receipts', 'transactions', 'accounts', 'invoices', 'suppliers', 'schedules', 'reports', 'preferences']
while (queue.length) { const id = queue.shift(); if (seen.has(id)) continue; seen.add(id)
  for (const target of graph.get(id) ?? []) if (graph.has(target)) queue.push(target)
}
record('overage-doorway', 'Invalid/overage flow reachable from normal Finance controls', {
  invalidReachable: seen.has('payment_invalid'), overageReachable: seen.has('payment_overage'),
  inboundInvalid: [...graph].filter(([, edges]) => edges.includes('payment_invalid')).map(([id]) => id),
})

const assigned = ['credit_note', 'customer_refund', 'customer_refund_done', 'customer_refund_existing',
  'expense_correction', 'expense_correction_done', 'expense_correction_review', 'paid_invoice_credit',
  'paid_invoice_credited', 'paid_refund_done', 'paid_refund_link', 'paid_refund_new', 'paid_refund_pick',
  'payment_create', 'payment_invalid', 'payment_link_013', 'payment_link_confirm', 'payment_new',
  'payment_new_013', 'payment_new_015', 'payment_overage', 'payment_overage_done', 'payment_overage_review',
  'payment_pick', 'payment_pick_013', 'payment_review_013']
const inventory = assigned.map(screen => ({ screen,
  bodyEqualAcrossWidths: JSON.stringify(view(screen, fresh()).content) === JSON.stringify(view(screen, fresh(),
    true).content),
  originalPhoneFieldsNotCanonical: nodes(financePresentation(mobile[`m_${screen}`]).content, {}, true)
    .filter(n => ['input', 'select', 'checkbox', 'textarea'].includes(n.component))
    .filter(n => !nodes(desktop[screen].content, {}, true).some(candidate => candidate.id === n.id))
    .map(n => n.id),
  controls: nodes(financePresentation(desktop[screen]).content, {}, true)
    .filter(n => n.interaction?.length || ['input', 'select', 'checkbox', 'textarea'].includes(n.component))
    .map(n => ({ id: n.id, component: n.component, props: n.props, actions: n.interaction })),
}))
const receipt = { revision, sourceRepo, node: process.version, executed: 'Immutable pure reducers/projections, no browser/server',
  results, inventory, sourceHashes: [...sources].map(([path, source]) => ({ path,
    sha256: createHash('sha256').update(source).digest('hex') })) }
mkdirSync(artifactDir, { recursive: true })
writeFileSync(`${artifactDir}/probe-results.json`, JSON.stringify(receipt, null, 2))
console.log(JSON.stringify({ revision, results, pageCount: inventory.length,
  matchingResponsiveBodies: inventory.filter(x => x.bodyEqualAcrossWidths).length }, null, 2))
hook.deregister()
