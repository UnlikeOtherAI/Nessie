import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'

// Read source blobs at the review pin, not this worktree or mutable coordinator files.
const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const output = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/code-round-2/17-suppliers'
const directory = 'admin/src/components/features/finance/'
const pages = ('customer_picker payables supplier supplier_bill supplier_bill_paid supplier_bill_source '
  + 'supplier_cafe supplier_defaults supplier_eurotrain supplier_merge supplier_merge_confirm supplier_new '
  + 'supplier_pay supplier_pay_confirm supplier_pay_new supplier_pay_new_confirm supplier_payment supplier_picker '
  + 'supplier_power suppliers suppliers_empty suppliers_no_matches suppliers_page_2').split(' ')
const read = file => execFileSync('git', ['-C', repository, 'show', `${revision}:${file}`],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const desktop = JSON.parse(read(`${directory}data/desktop.json`))
const mobile = JSON.parse(read(`${directory}data/mobile.json`))
const defaults = JSON.parse(read(`${directory}data/manifest.json`)).defaults
const context = vm.createContext({ Intl, Blob, TextEncoder, TextDecoder, atob, btoa })
const modules = new Map()
const moduleFor = file => {
  if (modules.has(file)) return modules.get(file)
  const module = new vm.SourceTextModule(stripTypeScriptTypes(read(file)), { context, identifier: file })
  modules.set(file, module)
  return module
}
const entry = new vm.SourceTextModule(`
export * from './finance-transition'; export * from './finance-records';
export * from './finance-record-presentation'; export * from './finance-search';
export * from './finance-collections'; export * from './mock-types';
export * from './mock-presentation'; export * from './finance-inventory';
`, { context, identifier: `${directory}review-entry.ts` })
await entry.link((specifier, parent) => moduleFor(path.posix.normalize(
  path.posix.join(path.posix.dirname(parent.identifier), `${specifier}.ts`))))
await entry.evaluate()
const api = entry.namespace
const initial = () => ({ state: { ...defaults }, records: api.initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const node = (screen, id) => flatten(desktop[screen].content).find(item => item.id === id)
const command = (session, screen, id) => api.applyFinanceCommand(session,
  { screen, nodeId: id, actions: node(screen, id)?.interaction ?? [] })
const manualCommand = (session, screen, id) => api.applyFinanceCommand(session,
  { screen, nodeId: id, actions: [{ type: 'navigation', targetRoute: screen }] })
const projected = (screen, session) => api.projectFinanceRecords(desktop[screen], screen, session)
const visibleNodes = (screen, session) => {
  const walk = nodes => nodes.flatMap(item => !api.visibleNode(item, session.state) ? []
    : [item, ...walk(item.children ?? [])])
  return walk(api.financePresentation(projected(screen, session)).content)
}
const text = (screen, session) => visibleNodes(screen, session).map(item =>
  api.boundProps(item, session.state).text ?? '').filter(Boolean).join(' | ')
const table = (screen, session, id) => visibleNodes(screen, session).find(item => item.id === id)?.props?.rows
const labels = { empty: 'No matching records', clear: 'Clear search', count: count => `${count} matches` }
const list = (screen, session, page, limit) => {
  const result = api.presentFinanceList(projected(screen, session), screen, session, desktop, labels, page, limit)
  return { rows: api.financeRecordNodes(result.screen, session.state).map(item => api.financeNodeText(item, session
    .state)),
    pagination: result.pagination }
}
const results = []
const record = (id, expected, observed, check) => results.push({ id, expected, observed,
  meetsExpectation: typeof check === 'function' ? Boolean(check(observed)) : check })

let session = initial()
session.fields = { 'supplier_new:input_1106': 'Paper House', 'supplier_new:input_1107': 'GB123456789',
  'supplier_new:input_1108': 'accounts@paper.example', 'supplier_new:input_1109': 'York' }
let result = command(session, 'supplier_new', 'button_1110')
record('create-edit-does-not-commit', 'Saved supplier appears in detail/list; fields are committed',
  { destination: result.destination, detail: text('supplier', result.session),
    rows: list('suppliers', result.session).rows, recordsUnchanged: JSON.stringify(session.records) === JSON.stringify(result.session.records),
    savedFields: result.session.savedFields }, value => value.detail.includes('Paper House')
      && value.rows.some(row => row.includes('Paper House')) && !value.recordsUnchanged)
result = command(session, 'supplier_new', 'button_1111')
record('cancel-retains-unsaved-fields', 'Cancel restores the supplier checkpoint', result.session.fields,
  value => !Object.keys(value).some(key => key.startsWith('supplier_new:')))
record('empty-state-remains-empty', 'Creating from empty state creates a supplier there',
  text('suppliers_empty', command(session, 'supplier_new', 'button_1110').session),
  value => value.includes('Paper House') && !value.includes('No suppliers'))
session = initial()
session.fields = { 'supplier_defaults:select_1122': 'Travel', 'supplier_defaults:select_1123': 'EUR',
  'supplier_defaults:select_1124': 'Exempt' }
result = command(session, 'supplier_defaults', 'button_1126')
record('defaults-save-no-effect', 'Saved defaults update supplier and future receipt suggestions',
  { destination: result.destination, detail: text('supplier', result.session), savedFields: result.session.savedFields,
    recordsUnchanged: JSON.stringify(session.records) === JSON.stringify(result.session.records) },
  value => value.detail.includes('Travel') && value.detail.includes('EUR') && !value.recordsUnchanged)
session = initial()
result = command(session, 'supplier_merge_confirm', 'button_1136')
record('merge-no-decision', 'Merge retains ownership/decision and cannot be offered as unfinished again',
  { destination: result.destination, sessionUnchanged: JSON.stringify(session) === JSON.stringify(result.session),
    mergeStillOffered: visibleNodes('supplier', result.session).some(item => item.id === 'button_1104') },
  value => !value.sessionUnchanged && !value.mergeStillOffered)

for (const amount of ['50.00', '0', '-1', '140.001', 'abc', '999999.00']) {
  session = initial()
  session.fields = { 'supplier_pay_new:input_2060': amount, 'supplier_pay_new:input_2061': '2026-11-06' }
  const review = command(session, 'supplier_pay_new', 'button_2064')
  result = command(review.session, 'supplier_pay_new_confirm', 'button_3265')
  record(`payment-input-${amount}`, 'Review/commit use valid entered amount/date or reject invalid input locally',
    { reviewDestination: review.destination, review: text('supplier_pay_new_confirm', review.session),
      destination: result.destination, movement: result.session.records.movements['power-sp224b'],
      paid: result.session.state.supplier_224_paid }, value => {
        const rejected = !value.movement && value.reviewDestination === 'supplier_pay_new' && !value.paid
        const valid = /^\d+(?:\.\d{1,2})?$/.test(amount) && Number(amount) > 0
        return rejected || valid && Number(value.movement?.amount) === -Number(amount)
          && value.movement?.date === '2026-11-06'
      })
}
session = initial()
const linked = command(session, 'supplier_pay_confirm', 'button_2066').session
const created = command(session, 'supplier_pay_new_confirm', 'button_3265').session
record('existing-new-share-movement-writer', 'Existing allocation refers to existing cash; create has distinct provenance',
  { before: Object.keys(session.records.movements), existing: linked.records.movements,
    newlyCreated: created.records.movements,
    identical: JSON.stringify(linked.records.movements) === JSON.stringify(created.records.movements) },
  value => !value.identical)
record('03-008-cash-row-present', 'New default supplier payment is readable in Transactions and Main account',
  { transactions: list('transactions', created, 0, 100).rows.filter(row => row.includes('SP224B')),
    account: api.financeRecordNodes(projected('account', created), created.state)
      .map(item => api.financeNodeText(item, created.state)).filter(row => row.includes('SP224B')) },
  value => value.transactions.length === 1 && value.account.length === 1)
const selectedMovement = { ...created, state: { ...created.state, finance_movement: 'power-sp224b' } }
record('03-008-cash-row-no-reciprocal-bill-link', 'New cash detail retains its SP-224 allocation doorway',
  { routes: visibleNodes('transaction', selectedMovement).flatMap(item => item.interaction ?? [])
    .filter(action => action.type === 'navigation').map(action => action.targetRoute) },
  value => value.routes.includes('supplier_bill'))
const repeated = command(created, 'supplier_pay_new_confirm', 'button_3265').session
record('repeated-default-command-idempotent-row', 'Repeating default command does not duplicate its row',
  { movements: Object.keys(repeated.records.movements), stillReachableReviewAction:
    visibleNodes('supplier_pay_new_confirm', repeated).some(item => item.id === 'button_3265') },
  Object.keys(repeated.records.movements).length === 1)
session = manualCommand(initial(), 'supplier_payment', 'finance-unlink-supplier-payment').session
record('unlink-stale-supplier-projections', 'Remove £100 allocation: £0 paid/£240 due everywhere; cash retained',
  { bill: table('supplier_bill', session, 'table_2030'), payment: text('supplier_payment', session),
    suppliers: list('suppliers', session).rows, power: text('supplier_power', session), payables: text('payables', session) },
  value => value.payment.includes('allocation removed') && value.suppliers.some(row => row.includes('£240.00 due'))
    && value.power.includes('£240.00 due') && value.payables.includes('£240.00 of £240.00 left'))
result = command(session, 'supplier_pay_confirm', 'button_2066')
record('allocate-after-unlink-overstates-paid', 'Allocating £140 with original £100 unlinked leaves £100 due',
  { originalUnlinked: result.session.state.supplier_original_unlinked, paid: result.session.state.supplier_224_paid,
    bill: text('supplier_bill', result.session), table: table('supplier_bill', result.session, 'table_3925') },
  value => !value.paid && value.bill.includes('100.00'))
record('paid-correction-doorway-missing', 'Paid bill retains an in-context doorway to correct either allocation',
  { paidBillRoutes: visibleNodes('supplier_bill', created).flatMap(item => item.interaction ?? [])
    .filter(action => action.type === 'navigation').map(action => action.targetRoute),
    paidTable: table('supplier_bill', created, 'table_3925') },
  value => value.paidBillRoutes.includes('supplier_payment'))
record('original-source-survives-unlink', 'SP-224 source identity/amounts survive allocation unlink',
  { source: text('supplier_bill_source', session), fields: table('supplier_bill_source', session, 'table_2042'),
    imagePresent: visibleNodes('supplier_bill_source', session).some(item => item.id === 'image_2043') },
  value => value.imagePresent && value.fields.some(row => row.c0 === 'Total' && row.c1 === '£240.00'))

session = command(initial(), 'receipt_delete', 'button_393').session
record('office-deletion-retires-harbour', 'Deleting OL-1082 retains unrelated Harbour HC-018 and its supplier doorway',
  { harbourDestination: api.resolveFinanceDestination('receipt_ready', session),
    cafeRows: api.financeRecordNodes(projected('supplier_cafe', session), session.state)
      .map(item => api.financeNodeText(item, session.state)) },
  value => value.harbourDestination === 'receipt_ready' && value.cafeRows.some(row => row.includes('HC-018')))
session = initial()
session.fields = { 'receipt_review:input_291': '125.00', 'receipt_review:input_292': '25.00',
  'receipt_review:input_293': '150.00' }
session = command(session, 'receipt_review', 'button_301').session
record('supplier-totals-stale-after-receipt-save', 'Supplier document reads £150 and purchase less £12 credit reads £138',
  { receiptRecordTotal: session.records.office.total,
    supplierRows: api.financeRecordNodes(projected('supplier', session), session.state)
      .map(item => api.financeNodeText(item, session.state)), suppliers: list('suppliers', session).rows },
  value => value.supplierRows.some(row => row.includes('£150.00')) && value.suppliers.some(row => row.includes('£138.00')))
session = command(initial(), 'receipt_fx', 'button_1995').session
record('eurotrain-ready-reopens-review', 'Supplier ET-432 reflects Ready and reopens reviewed record',
  { ready: session.state.euro_ready, supplierText: text('supplier_eurotrain', session),
    route: api.resolveFinanceDestination('receipt_fx', session) },
  value => value.supplierText.includes('Ready') && value.route === 'receipt_fx_ready')

for (const [screen, id] of [['customer_picker', 'input_945'], ['supplier_picker', 'input_1113'], ['payables', 'select_2332']]) {
  session = api.setFinanceSearch(initial(), screen, id, screen === 'payables' ? 'Overdue' : 'zz-no-match')
  record(`unconsumed-control-${screen}`, 'Scoped filter/search changes eligible records',
    { fields: session.fields, rows: api.financeRecordNodes(projected(screen, session), session.state)
      .map(item => api.financeNodeText(item, session.state)) }, value => value.rows.length === 0)
}
session = initial()
session.fields = { 'receipt_review:input_286': 'Other supplier' }
result = command(session, 'supplier_picker', 'section_1119')
record('supplier-picker-does-not-select', 'Selecting OfficeLab replaces the receipt supplier draft',
  { destination: result.destination, receiptSupplierDraft: result.session.fields['receipt_review:input_286'] },
  value => value.receiptSupplierDraft === 'OfficeLab')
session = api.setFinanceSearch(initial(), 'suppliers', 'input_1073', 'zz-no-match')
record('04-004-main-supplier-search', 'Main supplier search returns no rows', list('suppliers', session),
  list('suppliers', session).rows.length === 0)
result = command(session, 'suppliers_no_matches', 'button_2290')
record('legacy-clear-does-not-clear-search', 'Clear filters on preserved no-matches route clears main search',
  { query: result.session.state.finance_search_suppliers, reopened: list('suppliers', result.session) },
  value => !value.query && value.reopened.rows.length > 0)
record('legacy-no-matches-has-no-record-container', 'Existing alias displays matching rows or a coherent empty result',
  list('suppliers_no_matches', initial()),
  value => value.rows.length > 0 || value.pagination.total === 0)
record('supplier-paging-four-records', 'Authored two pages share 4 records; second page contains Harbour Cafe',
  { first: list('suppliers', initial()), second: list('suppliers_page_2', initial()) },
  list('suppliers', initial()).rows.length === 3 && list('suppliers_page_2', initial()).rows.length === 1)

const inventory = pages.map(id => {
  const financial = screen => flatten(api.financePresentation(screen).content).filter(item =>
    !item.id.includes('help') && !['Help / chat', 'Chat', 'Ask agent', 'Close panel'].includes(item.props?.label))
  const desk = financial(desktop[id])
  const phone = financial(mobile[`m_${id}`])
  const fields = nodes => nodes.filter(item => ['input', 'select', 'textarea', 'checkbox', 'upload'].includes(item.component))
    .map(item => ({ id: item.id, component: item.component, props: item.props }))
  const actions = nodes => nodes.filter(item => item.interaction?.length)
    .map(item => ({ id: item.id, label: item.props?.label, actions: item.interaction }))
  const canonical = api.financeInventory(desktop, mobile)[`m_${id}`]
  return { id, desktopFields: fields(desk), phoneFields: fields(phone), desktopActions: actions(desk),
    phoneActions: actions(phone), canonicalUsesDesktopBody: JSON.stringify(canonical.content) === JSON.stringify(
      desktop[id].content) }
})
const summary = { revision, repository, reportWorktree: process.cwd(), node: process.version,
  method: 'Pinned git blobs, built-in TypeScript stripping and in-memory VM; pure reducers/projections only. No browser or upstream execution.',
  passingExpectations: results.filter(item => item.meetsExpectation).length,
  failingExpectations: results.filter(item => !item.meetsExpectation).length, results }
mkdirSync(output, { recursive: true })
writeFileSync(path.join(output, 'probe-results.json'), JSON.stringify(summary, null, 2) + '\n')
writeFileSync(path.join(output, 'page-controls.json'), JSON.stringify({ revision, inventory }, null, 2) + '\n')
console.log(JSON.stringify({ revision, pages: pages.length, passing: summary.passingExpectations,
  failing: summary.failingExpectations, results: path.join(output, 'probe-results.json') }, null, 2))
