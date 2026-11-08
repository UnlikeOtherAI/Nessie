import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'

// No checkout files or installed dependencies are executed. Every product module
// and fixture below comes from the exact immutable review target via git show.
const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const output = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/code-round-2/02-receipt-review'
const root = 'admin/src/components/features/finance/'
const hashes = {}
function source(filename) {
  const bytes = execFileSync('git', ['-C', repository, 'show', `${revision}:${filename}`], { maxBuffer: 30_000_000 })
  hashes[filename] = createHash('sha256').update(bytes).digest('hex')
  return bytes.toString('utf8')
}
const modules = new Map()
function moduleFor(filename) {
  if (modules.has(filename)) return modules.get(filename)
  const code = source(filename)
  const module = filename.endsWith('.json')
    ? new vm.SyntheticModule(['default'], function () { this.setExport('default', JSON.parse(code)) }, { identifier: filename })
    : new vm.SourceTextModule(stripTypeScriptTypes(code), { identifier: filename })
  modules.set(filename, module)
  return module
}
async function load(filename) {
  const module = moduleFor(filename)
  if (module.status === 'unlinked') await module.link((specifier, referrer) => {
    if (!specifier.startsWith('.')) throw new Error(`Unexpected dependency ${specifier}`)
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(referrer.identifier), specifier))
    return moduleFor(resolved.endsWith('.json') ? resolved : `${resolved}.ts`)
  })
  if (module.status !== 'evaluated') await module.evaluate()
  return module.namespace
}
const transition = await load(`${root}finance-transition.ts`)
const records = await load(`${root}finance-records.ts`)
const receipt = await load(`${root}receipt-record.ts`)
const search = await load(`${root}finance-search.ts`)
const projection = await load(`${root}finance-record-presentation.ts`)
const types = await load(`${root}mock-types.ts`)
const collections = await load(`${root}finance-collections.ts`)
const presentation = await load(`${root}mock-presentation.ts`)
const screens = JSON.parse(source(`${root}data/desktop.json`))
const defaults = JSON.parse(source(`${root}data/manifest.json`)).defaults
const fresh = () => ({ state: { ...defaults }, records: records.initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const node = (screen, id) => flatten(screens[screen].content).find(item => item.id === id)
function act(session, screen, id) {
  const control = node(screen, id)
  if (!control) throw new Error(`Missing authored ${screen}/${id}`)
  return transition.applyFinanceCommand(session, { screen, nodeId: id, actions: control.interaction ?? [] })
}
const edit = (session, screen, values) => Object.entries(values).reduce((current, [id, value]) =>
  search.setFinanceSearch(current, screen, id, value), session)
const labels = { empty: 'No matches', clear: 'Clear search', count: count => `${count} matches` }
function projected(session, id) {
  return projection.projectFinanceRecords(screens[id], id, session)
}
function visibleText(session, screen) {
  const clean = presentation.financePresentation(screen).content
  const walk = nodes => nodes.flatMap(item => {
    if (!types.visibleNode(item, session.state)) return []
    const props = types.boundProps(item, session.state)
    return [props.text ?? '', props.rows ? JSON.stringify(props.rows) : '', ...walk(item.children ?? [])]
  })
  return walk(clean).filter(Boolean).join(' | ')
}
function list(session, id) {
  const result = search.presentFinanceList(projected(session, id), id, session, screens, labels, 0, 100)
  return { total: result.pagination.total, text: visibleText(session, result.screen),
    routes: collections.financeRecordNodes(result.screen, session.state).map(item =>
      item.interaction?.find(action => action.type === 'navigation')?.targetRoute) }
}
const observations = []
function check(id, expected, actual, pass) { observations.push({ id, expected, actual, pass }) }

let session = edit(fresh(), 'receipt_review', { select_285: 'Credit note', input_286: 'Changed supplier',
  input_287: 'REV-02', input_288: '2026-11-03', select_289: 'EUR — Euro', input_291: '70.00',
  input_292: '14.00', input_293: '84.00', select_294: 'Travel', input_295: 'Changed tag' })
let result = act(session, 'receipt_review', 'button_302')
session = result.session
check('save-consumes-ten-fields', 'All ten reviewed values enter the office record', session.records.office,
  Object.entries({ type: 'Credit note', supplier: 'Changed supplier', reference: 'REV-02', date: '2026-11-03',
    currency: 'EUR — Euro', net: '70.00', tax: '14.00', total: '84.00', category: 'Travel', tags: 'Changed tag' })
    .every(([key, value]) => session.records.office[key] === value))
const ready = visibleText(session, projected(session, 'receipt_ready_unlinked'))
check('ready-readback', 'Changed supplier / REV-02 / Travel / EUR 84 / Changed tag', ready,
  ready.includes('Changed supplier') && ready.includes('84.00') && ready.includes('Changed tag'))
const queue = visibleText(session, projected(session, 'ready_queue'))
check('queue-readback', 'Changed supplier and EUR 84 in Ready queue', queue,
  queue.includes('Changed supplier') && queue.includes('84.00'))
const editedList = list(session, 'receipts')
check('currency-list', 'EUR amount remains EUR in ordinary receipts list', editedList.text,
  editedList.text.includes('€84.00') && !editedList.text.includes('£84.00'))
check('cash-separation', 'Mark ready creates no cash movement', Object.keys(session.records.movements),
  Object.keys(session.records.movements).length === 0)

session = edit(fresh(), 'linked_receipt_edit', { input_375: 'Linked correction', input_382: '126.00', select_383: 'Software' })
session.state.office_ready = true
session.state.evidence_linked = true
result = act(session, 'linked_receipt_edit', 'button_387')
check('linked-edit-save', 'Linked editor saves its supplier/total/category before re-review', result.session.records.office,
  result.session.records.office.supplier === 'Linked correction' && result.session.records.office.total === '126.00')

session = edit(fresh(), 'receipt_manual', { select_306: 'Supplier invoice', input_307: 'Manual supplier',
  input_308: 'MAN-02', input_309: '2026-11-04', select_310: 'EUR — Euro', input_312: '', input_313: '0',
  input_314: '42.00', select_315: 'Travel', input_316: 'Manual tag', input_319: 'Paper original checked' })
result = act(session, 'receipt_manual', 'button_320')
check('manual-save', 'Save for review retains entered manual receipt and reason',
  { destination: result.destination, office: result.session.records.office,
    review: receipt.receiptFieldValues('receipt_review', result.session) },
  result.session.records.office.supplier === 'Manual supplier' && result.session.records.office.total === '42.00')

session = edit(fresh(), 'receipt_bulk', { checkbox_543: 'false', checkbox_544: 'false', checkbox_545: 'false' })
session = edit(session, 'bulk_category', { select_551: 'Travel' })
result = act(session, 'bulk_category', 'button_552')
check('empty-bulk-selection', 'No selected receipt means no mutation or two-updated success',
  { destination: result.destination, category: result.session.records.office.category,
    officeCategorySaved: result.session.state.office_category_saved, harbourCategory: result.session.state
      .harbour_category },
  result.destination !== 'bulk_result' && !result.session.state.office_category_saved)
session = edit(fresh(), 'bulk_category', { select_551: 'Travel' })
result = act(session, 'bulk_category', 'button_552')
check('bulk-category-value', 'OfficeLab and Harbour receive selected Travel; conflicted Eurotrain is retained',
  { office: result.session.records.office.category, harbour: result.session.state.harbour_category,
    result: visibleText(result.session, projected(result.session, 'bulk_result')) },
  result.session.records.office.category === 'Travel' && result.session.state.harbour_category === 'Travel')
session = edit(fresh(), 'receipt_bulk', { checkbox_543: 'false' })
result = act(session, 'receipt_bulk', 'button_548')
check('clear-bulk-selection', 'Clear selection removes previous checkbox state', result.session.fields,
  !Object.keys(result.session.fields).some(key => key.startsWith('receipt_bulk:')))

session = fresh()
result = act(session, 'receipt_filters', 'button_73')
let filtered = list(result.session, 'receipt_filtered')
check('default-filter', 'Default OfficeLab filter contains no Harbour, Eurotrain or Studio Power', filtered,
  !filtered.text.includes('Harbour') && !filtered.text.includes('Eurotrain') && !filtered.text.includes('Studio Power'))
session = edit(fresh(), 'receipt_filters', { input_65: 'No such supplier', input_66: '2027-01-01', input_67: '2027-01-31',
  select_69: 'Credit note', select_70: 'Scan', select_71: 'EUR', select_72: 'Uncategorised' })
result = act(session, 'receipt_filters', 'button_73')
filtered = list(result.session, 'receipt_filtered')
check('all-filter-fields', 'Nonmatching seven-field filter yields zero records and truthful applied scope', filtered,
  filtered.total === 0)
result = act(session, 'receipt_filters', 'button_74')
check('clear-filter-fields', 'Clear filters retires seven local draft values', result.session.fields,
  !Object.keys(result.session.fields).some(key => key.startsWith('receipt_filters:')))

session = edit(fresh(), 'receipt_review', { input_291: '100.00', input_292: '25.00', input_293: '120.00' })
result = act(session, 'receipt_review', 'button_302')
check('invalid-mark-ready', '100 + 25 != 120 stays Needs review with recoverable values',
  { destination: result.destination, ready: result.session.state.office_ready, record: result.session.records.office },
  result.destination === 'receipt_invalid' && !result.session.state.office_ready)
session = edit(fresh(), 'receipt_invalid', { input_2400: '200.00', input_2401: '40.00', input_2402: '240.00' })
result = act(session, 'receipt_invalid', 'button_1930')
check('invalid-recovery-edit', 'Correct fields returns the edited 200/40/240 to the review form',
  receipt.receiptFieldValues('receipt_review', result.session),
  receipt.receiptFieldValues('receipt_review', result.session).input_293 === '240.00')

session = edit(fresh(), 'receipt_edit_ready', { input_375: 'Cancelled supplier' })
result = act(session, 'receipt_edit_ready', 'button_388')
const reopened = { ...receipt.receiptFieldValues('receipt_edit_ready', result.session),
  ...Object.fromEntries(Object.entries(result.session.fields).filter(([key]) => key.startsWith('receipt_edit_ready:'))
    .map(([key, value]) => [key.split(':')[1], value])) }
check('cancel-editor', 'Cancel reopens committed OfficeLab, without later accidental save of cancelled draft', reopened,
  reopened.input_375 === 'OfficeLab')
session = edit(fresh(), 'receipt_review', { input_286: 'Unsaved supplier' })
result = act(session, 'receipt_review', 'button_5428')
check('ordinary-back-dirty', 'Dirty editor Back reaches the unsaved decision', result.destination,
  result.destination === 'unsaved_receipt')
result = act(session, 'unsaved_receipt', 'button_443')
check('explicit-discard', 'Explicit discard restores the committed review record', result.session.fields,
  receipt.receiptFieldValues('receipt_review', result.session).input_286 === 'OfficeLab'
  && !result.session.fields['receipt_review:input_286'])

session = fresh()
session.state.office_ready = true
session.state.evidence_linked = true
result = act(session, 'receipt_delete', 'button_394')
check('keep-linked-context', 'Keep receipt returns to linked editor', result.destination,
  result.destination === 'linked_receipt_edit')
result = act(session, 'receipt_delete', 'button_393')
session = result.session
check('deleted-main-doorway', 'Deleted original and review are tombstoned; transaction survives',
  { original: transition.resolveFinanceDestination('receipt_source', session),
    review: transition.resolveFinanceDestination('receipt_review', session),
    transaction: transition.resolveFinanceDestination('transaction', session), linked: session.state.evidence_linked },
  transition.resolveFinanceDestination('receipt_source', session) === 'receipt_deleted'
  && transition.resolveFinanceDestination('transaction', session) === 'transaction' && !session.state.evidence_linked)
check('deleted-alias', 'Deleted receipt linked editor cannot expose removed extracted fields',
  transition.resolveFinanceDestination('linked_receipt_edit', session),
  transition.resolveFinanceDestination('linked_receipt_edit', session) === 'receipt_deleted')
check('deleted-processing-row', 'Deleted receipt leaves no OfficeLab processing row', list(session, 'receipts').routes,
  !list(session, 'receipts').routes.includes('receipt_processing'))

session = search.setFinanceSearch(fresh(), 'receipts', 'input_2', 'zz-no-existing-receipt')
filtered = list(session, 'receipts')
check('search-no-matches', 'Search produces zero rows and recoverable empty result', filtered, filtered.total === 0)
session = act(fresh(), 'import_confirm_corrected', 'button_3247').session
const imported = collections.financeRecordNodes(projected(session, 'transactions'), session.state)
  .find(item => item.id === 'movement-import-cleaners')
session = transition.applyFinanceCommand(session, { screen: 'transactions', nodeId: imported.id,
  actions: imported.interaction }).session
session = act(session, 'receipt_review', 'button_302').session
session = act(session, 'receipt_match_confirm', 'button_539').session
result = act(session, 'receipt_ready_linked', 'section_1794')
check('linked-transaction-identity', 'OfficeLab linked transaction opens OfficeLab after another movement was inspected',
  { destination: result.destination, movement: result.session.state.finance_movement,
    text: visibleText(result.session, projected(result.session, 'transaction')) },
  !result.session.state.finance_movement)

session = fresh()
session.state.office_ready = true
session.state.evidence_linked = false
result = act(session, 'receipt_ready_unlinked', 'button_353')
session = edit(result.session, result.destination, { input_618: 'New Paper Shop', select_619: 'Company card · GBP',
  input_621: '84.00', input_622: '2026-11-04', input_625: 'NEW-02', select_624: 'Travel' })
result = act(session, 'transaction_new', 'button_634')
check('create-transaction-from-receipt', 'Chosen local transaction is created/readable and associated with the originating receipt',
  { destination: result.destination, movements: result.session.records.movements,
    linked: result.session.state.evidence_linked, text: visibleText(result.session, projected(result.session, 'transaction')) },
  Object.values(result.session.records.movements).some(item => item.payee === 'New Paper Shop' && item.amount === '-84.00'))

mkdirSync(output, { recursive: true })
writeFileSync(path.join(output, 'results.json'), JSON.stringify({ revision, repository,
  executed: 'Pinned reducers/projections only; no browser, React mount, upstream execution or services',
  sourceHashes: hashes, observations }, null, 2) + '\n')
for (const item of observations) console.log(`${item.pass ? 'PASS' : 'FAIL'} ${item.id}: ${JSON.stringify(item.actual)}`)
console.log(JSON.stringify({ passed: observations.filter(item => item.pass).length,
  failed: observations.filter(item => !item.pass).length, output }))
process.exitCode = observations.some(item => !item.pass) ? 1 : 0
