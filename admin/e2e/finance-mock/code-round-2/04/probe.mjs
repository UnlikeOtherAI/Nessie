import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { posix } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'
import { SourceTextModule } from 'node:vm'

// No product files/dependencies are executed from a mutable working tree.
const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const output = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/code-round-2/04-receipt-duplicates-conflicts'
const root = 'admin/src/components/features/finance/'
const hashes = {}
const read = file => {
  const source = execFileSync('git', ['-C', repository, 'show', `${revision}:${file}`],
    { encoding: 'utf8', maxBuffer: 50_000_000 })
  hashes[file] = createHash('sha256').update(source).digest('hex')
  return source
}
const modules = new Map()
const makeModule = file => {
  if (!modules.has(file)) modules.set(file, new SourceTextModule(stripTypeScriptTypes(read(file)), {
    identifier: file }))
  return modules.get(file)
}
const load = async name => {
  const module = makeModule(root + name + '.ts')
  if (module.status === 'unlinked') await module.link((specifier, parent) =>
    makeModule(posix.normalize(posix.join(posix.dirname(parent.identifier), specifier)) + '.ts'))
  if (module.status !== 'evaluated') await module.evaluate()
  return module.namespace
}
const { initialFinanceRecords } = await load('finance-records')
const { applyFinanceCommand } = await load('finance-transition')
const { projectFinanceRecords } = await load('finance-record-presentation')
const { visibleNode, boundProps } = await load('mock-types')
const { setFinanceSearch } = await load('finance-search')
const { financeRecordNodes } = await load('finance-collections')
const desktop = JSON.parse(read(root + 'data/desktop.json'))
const mobile = JSON.parse(read(root + 'data/mobile.json'))
const defaults = JSON.parse(read(root + 'data/manifest.json')).defaults
const { financeInventory } = await load('finance-inventory')
const inventory = financeInventory(desktop, mobile)
const fresh = () => ({ state: { ...defaults }, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })
const view = (screen, session) => projectFinanceRecords(desktop[screen], screen, session)
const allNodes = screen => {
  const nodes = []
  const walk = items => items.forEach(node => { nodes.push(node); walk(node.children ?? []) })
  walk(screen.content)
  return nodes
}
const node = (screen, id, session) => allNodes(view(screen, session)).find(item => item.id === id)
const act = (session, screen, id) => {
  const source = node(screen, id, session)
  if (!source) throw new Error(`Missing node ${screen}/${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: source.interaction ?? [] })
}
const field = (session, screen, id, value) => setFinanceSearch(session, screen, id, value)
const props = (session, screen, id) => boundProps(node(screen, id, session), session.state)
const results = []
const check = (id, expectation, actual, pass) => results.push({ id, expectation, actual, pass })

// 01-002: the selected enum now reaches the confirmation, but row identity does not.
let s = field(fresh(), 'duplicate_compare', 'select_2386', 'Email copy')
s = act(s, 'duplicate_compare', 'button_477').session
check('canonical-confirmation-fixed', 'Email selection reaches confirmation',
  props(s, 'duplicate_confirm', 'heading_5904').text,
  props(s, 'duplicate_confirm', 'heading_5904').text === 'Keep the email copy?')
s = act(s, 'duplicate_confirm', 'button_481').session
check('canonical-history-fixed', 'History names the kept email copy', props(s, 'duplicate_history', 'paragraph_4272').text,
  props(s, 'duplicate_history', 'paragraph_4272').text.includes('email copy kept'))
check('C04-001-row-identity', 'The alternate list row must name the first upload when email is canonical',
  { title: props(s, 'receipts', 'text_4285').text, detail: props(s, 'receipts', 'text_4286').text,
    openedTitle: props(s, 'receipt_duplicate', 'heading_5952').text },
  !props(s, 'receipts', 'text_4285').text.toLowerCase().includes('email copy'))
check('C04-001-kept-door', 'Canonical email detail must describe the kept receipt, not a separate purchase',
  { destination: act(s, 'receipt_duplicate', 'button_4275').destination,
    detail: props(s, 'office_email_review', 'paragraph_4304').text },
  !props(s, 'office_email_review', 'paragraph_4304').text.includes('kept this as a separate purchase'))

// Continue must stage a new selection without rewriting a previously confirmed decision.
s = fresh()
s = act(s, 'duplicate_compare', 'button_477').session
s = act(s, 'duplicate_confirm', 'button_481').session
s = act(s, 'receipt_duplicate', 'button_492').session
s = field(s, 'duplicate_compare', 'select_2386', 'Email copy')
s = act(s, 'duplicate_compare', 'button_477').session
s = act(s, 'duplicate_confirm', 'button_482').session
s = act(s, 'duplicate_compare', 'button_5881').session
check('C04-002-unconfirmed-overwrite', 'Change selection and Back preserve confirmed First upload',
  { decision: s.state.office_duplicate_decision, canonical: s.state.office_canonical,
    history: props(s, 'duplicate_history', 'paragraph_4272').text }, s.state.office_canonical === 'First upload')

// The reason is a supported free input, not a finite outcome selector.
const reason = 'Different goods: paper on first receipt; ink on second'
s = field(fresh(), 'duplicate_separate', 'input_484', reason)
s = act(s, 'duplicate_separate', 'button_486').session
check('C04-003-separate-reason', 'History shows the submitted reason',
  { field: s.fields['duplicate_separate:input_484'], history: props(s, 'duplicate_history', 'paragraph_4273').text },
  props(s, 'duplicate_history', 'paragraph_4273').text.includes(reason))
check('separate-dismissal-fixed', 'Separate decision removes pending pair',
  { decision: s.state.office_duplicate_decision, rows: financeRecordNodes(view('duplicates', s), s.state).length },
  financeRecordNodes(view('duplicates', s), s.state).length === 0)

// A conflict over Total must keep unrelated unsaved fields.
s = field(fresh(), 'receipt_review', 'input_286', 'OfficeLab corrected supplier')
s = field(s, 'receipt_review', 'input_295', 'Urgent, November')
s = field(s, 'receipt_conflict', 'select_437', 'Latest value: £126.00')
s = act(s, 'receipt_conflict', 'button_438').session
check('conflict-total-fixed', 'Selected latest total reaches shared receipt', s.records.office.total, s.records.office.total === '126.00')
check('C04-004-conflict-draft-loss', 'Latest Total keeps supplier/tags entered before conflict',
  { supplier: s.fields['receipt_review:input_286'] ?? s.records.office.supplier,
    tags: s.fields['receipt_review:input_295'] ?? s.records.office.tags },
  (s.fields['receipt_review:input_286'] ?? s.records.office.supplier) === 'OfficeLab corrected supplier')
const unresolved = act(fresh(), 'receipt_conflict', 'button_438')
check('C04-004-unresolved-choice', 'Review selected values stays at conflict until a value is selected',
  { destination: unresolved.destination, total: unresolved.session.records.office.total }, unresolved.destination === 'receipt_conflict')
check('C04-004-conflict-readback', 'The retained latest total appears in the receipt matching review',
  { retained: s.records.office.total, receipt: props(s, 'receipt_match', 'paragraph_526').text,
    comparison: props(s, 'receipt_match_confirm', 'table_537').rows },
  JSON.stringify(props(s, 'receipt_match_confirm', 'table_537').rows).includes('126.00'))

// A previous dynamic movement must not become the receipt's matching target.
s = fresh()
s = act(s, 'import_confirm_corrected', 'button_3247').session
s = act(s, 'transactions', 'movement-import-cleaners').session
s = act(s, 'receipt_review', 'button_302').session
s = act(s, 'receipt_ready_unlinked', 'button_352').session
const before = Object.keys(s.records.movements).length
s = act(s, 'receipt_match', 'section_532').session
const linked = act(s, 'receipt_match_confirm', 'button_539')
s = linked.session
check('C04-005-match-record', 'OfficeLab match opens the reviewed OfficeLab cash entry',
  { destination: linked.destination, selectedMovement: s.state.finance_movement,
    title: props(s, 'transaction', 'heading_6209').text, table: props(s, 'transaction', 'table_604').rows,
    evidenceLinked: s.state.evidence_linked },
  props(s, 'transaction', 'heading_6209').text.includes('OfficeLab'))
check('match-no-new-cash-fixed', 'Linking evidence creates no additional movement',
  { before, after: Object.keys(s.records.movements).length }, before === Object.keys(s.records.movements).length)

// Search/create alternatives do not carry a return/pending-receipt context.
s = { ...fresh(), state: { ...defaults, office_ready: true, evidence_linked: false } }
s = act(s, 'receipt_match', 'button_535').session
const created = act(s, 'transaction_new', 'button_634')
check('C04-006-create-receipt-context', 'Create instead links the selected receipt to its resulting transaction',
  { selectedReceiptVisible: visibleNode(node('transaction_new', 'section_633', s), s.state),
    destination: created.destination, linked: created.session.state.evidence_linked,
    movements: Object.keys(created.session.records.movements) }, created.session.state.evidence_linked === true)

// History and external-delivery summaries must share the retained receipt state.
s = field(fresh(), 'receipt_review', 'select_294', 'Software')
s = act(s, 'receipt_review', 'button_302').session
check('C04-007-history-category', 'History reports the saved category',
  { saved: s.records.office.category, history: props(s, 'receipt_history', 'list_456').items,
    badge: props(s, 'receipt_history', 'badge_4227').text },
  props(s, 'receipt_history', 'list_456').items.some(item => item.text.includes('Software')))
s = act(s, 'agent_xero', 'button_2517').session
check('C04-008-delivery-retention', 'Reopening receipt reads the completed Xero draft outcome',
  { result: props(s, 'receipt_xero_sent', 'paragraph_2521').text,
    reopened: props(s, 'receipt_ready_linked', 'paragraph_2511').text,
    repeatedAction: Boolean(node('agent_xero', 'button_2517', s)) },
  props(s, 'receipt_ready_linked', 'paragraph_2511').text !== 'Xero: not sent')

// The normal pending duplicate doorway still renders the deleted first-upload source.
s = act(fresh(), 'receipt_delete', 'button_393').session
const remaining = financeRecordNodes(view('receipts', s), s.state)
const duplicateDoor = remaining.find(item => item.id === 'section_35')
check('C04-009-deleted-source', 'Deleting first upload retires its duplicate comparison/original',
  { deleted: s.state.office_deleted, duplicateDoorSurvives: Boolean(duplicateDoor),
    comparisonDestination: duplicateDoor ? act(s, 'receipts', duplicateDoor.id).destination : null,
    firstUploadImagePresent: Boolean(node('duplicate_compare', 'image_468', s)) },
  !duplicateDoor || act(s, 'receipts', duplicateDoor.id).destination !== 'duplicate_compare')

const owned = ['duplicate_compare', 'duplicate_confirm', 'duplicate_history', 'duplicate_separate', 'duplicates',
  'receipt_conflict', 'receipt_duplicate', 'receipt_history', 'receipt_match', 'receipt_match_confirm', 'receipt_xero_sent']
check('phone-canonical-body', 'Every owned phone body uses the audited desktop nodes and authored phone context',
  owned.map(id => ({ id, body: inventory[`m_${id}`].content === desktop[id].content,
    context: inventory[`m_${id}`].context === mobile[`m_${id}`].context })),
  owned.every(id => inventory[`m_${id}`].content === desktop[id].content
    && inventory[`m_${id}`].context === mobile[`m_${id}`].context))

mkdirSync(output, { recursive: true })
const report = { revision, repository, node: process.version, kind: 'immutable-source module probe; no browser/server',
  hashes, results, passed: results.filter(item => item.pass).length, failed: results.filter(item => !item.pass).length }
writeFileSync(output + '/results.json', JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
process.exitCode = report.failed ? 1 : 0
