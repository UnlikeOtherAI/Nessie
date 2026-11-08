// Bounded source probe: reads immutable Git blobs; installs nothing and starts no service.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'

const repository = String.raw`C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const output = String.raw`D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\13-invoice-create-lines`
const root = 'admin/src/components/features/finance/'
const read = name => execFileSync('git', ['-C', repository, 'show', `${revision}:${name}`], {
  encoding: 'utf8', maxBuffer: 60 * 1024 * 1024,
})
const context = vm.createContext({ console, Intl })
const modules = new Map()
const moduleFor = name => {
  if (!modules.has(name)) modules.set(name, new vm.SourceTextModule(
    stripTypeScriptTypes(read(name), { mode: 'strip' }), { context, identifier: name },
  ))
  return modules.get(name)
}
const linker = (specifier, referring) => moduleFor(path.posix.join(path.posix.dirname(referring.identifier), `${specifier}.ts`))
const load = async name => {
  const module = moduleFor(root + name + '.ts')
  if (module.status === 'unlinked') await module.link(linker)
  if (module.status !== 'evaluated') await module.evaluate()
  return module.namespace
}
const { applyFinanceCommand, resolveFinanceDestination } = await load('finance-transition')
const { initialFinanceRecords } = await load('finance-records')
const { setFinanceSearch, presentFinanceList } = await load('finance-search')
const { projectFinanceRecords } = await load('finance-record-presentation')
const { financeRecordNodes, financeNodeText } = await load('finance-collections')
const { boundProps, visibleNode } = await load('mock-types')
const screens = JSON.parse(read(root + 'data/desktop.json'))
const defaults = JSON.parse(read(root + 'data/manifest.json')).defaults
const initial = () => ({ state: { ...defaults }, records: initialFinanceRecords(), fields: {}, savedFields: {},
  epoch: 0,
  menuScreen: 'overview' })
const nodes = items => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const find = (screen, id) => nodes([...screens[screen].context, ...screens[screen].content]).find(node => node
  .id === id)
const execute = (session, screen, id) => {
  const node = find(screen, id)
  if (!node) throw new Error(`Unknown ${screen}/${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
const command = (session, screen, id, destination) => applyFinanceCommand(session, { screen, nodeId: id,
  actions: [{ type: 'navigation', targetRoute: destination }] })
const field = (session, screen, id, value) => setFinanceSearch(session, screen, id, value)
const project = (screen, session) => projectFinanceRecords(screens[screen], screen, session)
const visible = (items, session) => items.flatMap(node => node.pane || !visibleNode(node, session.state) ? []
  : [{ id: node.id, props: boundProps(node, session.state) }, ...visible(node.children ?? [], session)])
const text = (screen, session) => JSON.stringify(visible(project(screen, session).content, session))
const labels = { empty: 'No matching records', clear: 'Clear search', count: count => `${count} matching records` }
const list = (screen, session, page, size) => presentFinanceList(project(screen, session), screen, session,
  screens, labels, page, size)
const rowText = (view, session) => financeRecordNodes(view.screen, session.state)
  .map(node => financeNodeText(node, session.state).trim())
const results = []
const record = (id, expected, actual, pass) => results.push({ id, expected, actual, pass })

// Header and inline first-line edits: read back through Save, Preview and the list.
let session = initial()
for (const [id, value] of Object.entries({ input_930: 'INV-999', input_931: '2026-12-01', input_932: '2026-12-31',
  select_934: 'EUR', input_935: 'Consulting corrected', input_936: '2', input_937: '100.00', select_939: 'Zero rated' })) {
  session = field(session, 'invoice_new', id, value)
}
session = execute(session, 'invoice_new', 'button_942').session
record('header-save', 'Saved reference/currency/dates affect draft, preview and list', {
  savedReference: session.savedFields['invoice_new:input_930'], draftHasReference: text('invoice_draft', session).includes('INV-999'),
  previewHasReference: text('invoice_preview', session).includes('INV-999'), rows: rowText(list('invoices', session), session),
}, text('invoice_draft', session).includes('INV-999'))
record('editor-cross-read', 'Inline first-line edits appear in the line manager', {
  inline: session.fields['invoice_new:input_935'], manager: find('invoice_lines', 'input_2076').props.value,
}, find('invoice_lines', 'input_2076').props.value === session.fields['invoice_new:input_935'])

// Independent two-line editor, including valid tax and quantity choices.
session = initial()
for (const [id, value] of Object.entries({ input_2076: 'Consulting corrected', input_2077: '2', input_2078: '100.00',
  input_2083: 'Handbook corrected', input_2084: '3', input_2085: '20.00', select_2087: '20% VAT' })) {
  session = field(session, 'invoice_lines', id, value)
}
let transition = execute(session, 'invoice_lines', 'button_2091')
session = transition.session
record('line-save', 'Changed two-line values and tax appear in the saved draft', {
  destination: transition.destination, draftTable: find('invoice_multiline_draft', 'table_2095').props.rows,
  savedKeys: Object.keys(session.savedFields), editedKeys: Object.keys(session.fields),
}, text('invoice_multiline_draft', session).includes('Handbook corrected'))

// Actual missing quantity must gate Save/Issue, rather than depend on the removed scenario chooser.
session = field(initial(), 'invoice_lines', 'input_2084', '')
transition = execute(session, 'invoice_lines', 'button_2091')
session = transition.session
const issue = execute(session, 'invoice_multiline_draft', 'button_2098')
const lineIssueConfirmation = nodes(screens.invoice_issue.content).find(node => node.interaction?.some(action =>
  action.type === 'set_state' && action.stateKey === 'invoice_015_status' && action.value === 'issued'))
const invalidLineIssued = execute(issue.session, 'invoice_issue', lineIssueConfirmation.id)
record('missing-quantity', 'Missing quantity returns a retained error/correction, and cannot issue', {
  saveDestination: transition.destination, issueDestination: issue.destination, quantity: session.fields['invoice_lines:input_2084'],
  finalDestination: invalidLineIssued.destination, finalStatus: invalidLineIssued.session.state.invoice_015_status,
}, invalidLineIssued.session.state.invoice_015_status !== 'issued')
session = field(initial(), 'invoice_new', 'input_932', '')
session = execute(session, 'invoice_new', 'button_942').session
transition = execute(session, 'invoice_draft', 'button_958')
const confirmIssue = nodes(screens.invoice_issue.content).find(node => node.interaction?.some(action =>
  action.type === 'set_state' && action.stateKey === 'invoice_015_status' && action.value === 'issued'))
if (!confirmIssue) throw new Error('Missing issue confirmation')
const issued = execute(transition.session, 'invoice_issue', confirmIssue.id)
record('missing-due-date', 'Missing due date prevents final issue and exposes the authored correction', {
  destination: issued.destination, status: issued.session.state.invoice_015_status, dueDate: issued.session.fields['invoice_new:input_932'],
}, issued.session.state.invoice_015_status !== 'issued')

// Filters and both clear actions.
session = initial()
for (const [id, value] of Object.entries({ select_923: 'Paid', select_924: 'Oak & Co', select_925: 'EUR' })) {
  session = field(session, 'invoice_filters', id, value)
}
session = execute(session, 'invoice_filters', 'button_926').session
record('filters', 'Paid + EUR excludes all GBP/open invoices', {
  selected: session.fields, rows: rowText(list('invoices', session, 0, 25), session),
}, list('invoices', session, 0, 25).pagination.total === 0)
session = field(session, 'invoices', 'input_906', 'NO-SUCH-INVOICE')
session = execute(session, 'invoices_no_matches', 'button_2282').session
record('clear-filters-search', 'Clear filters restores the invoice list including its search state', {
  query: session.state.finance_search_invoices, rows: rowText(list('invoices', session), session),
}, list('invoices', session).pagination.total > 0)
session = field(initial(), 'invoices_no_matches', 'input_2280', 'INV-014')
record('no-match-editor', 'Editing the displayed recovery search finds INV-014', {
  localField: session.fields['invoices_no_matches:input_2280'], query: session.state.finance_search_invoices ?? '',
  pagination: list('invoices_no_matches', session).pagination, rows: rowText(list('invoices_no_matches', session), session),
}, rowText(list('invoices_no_matches', session), session).some(row => row.includes('INV-014')))

// Initial shared paging works, but row -> detail -> authored Back loses the page/size.
session = initial()
record('base-paging', 'All four fixture records are reachable across two pages', {
  first: rowText(list('invoices', session), session), second: rowText(list('invoices', session, 1), session),
}, rowText(list('invoices', session, 1), session).some(row => row.includes('INV-012')))
const chosenPage = list('invoices', session, 1, 1)
transition = execute(session, 'invoice_draft', 'button_6847')
const returnedPage = list(transition.destination, transition.session)
record('page-readback', 'Opening INV-015 from page 2 at size 1 and Back retains the list context', {
  before: { pagination: chosenPage.pagination, rows: rowText(chosenPage, session) },
  backDestination: transition.destination,
  after: { pagination: returnedPage.pagination, rows: rowText(returnedPage, transition.session) },
}, returnedPage.pagination.page === 1 && returnedPage.pagination.pageSize === 1)

// Removal entry and completed retained-line draft.
session = initial()
transition = execute(session, 'invoice_lines', 'button_2081')
const afterRemoval = JSON.stringify(transition.session)
const back = execute(transition.session, 'invoice_line_removed', 'button_9550')
record('remove-back', 'Back and Restore have distinguishable retained removal effects', {
  removalMutatedSession: afterRemoval !== JSON.stringify(session), backDestination: back.destination,
  restoredDesign: visible(project('invoice_lines', back.session).content, back.session).some(node => node.id === 'input_2076'),
}, afterRemoval !== JSON.stringify(session))
session = execute(transition.session, 'invoice_line_removed', 'button_3421').session
// Return to the line-removal result through real Back, then explicitly restore the design line.
const remainderBack = nodes(screens.invoice_remainder_draft.content).find(node => node.props?.label === 'Back')
session = execute(session, 'invoice_remainder_draft', remainderBack.id).session
session = execute(session, 'invoice_line_removed', 'button_3422').session
session = execute(session, 'invoice_lines', 'button_2091').session
record('restore-save-summary', 'Restore + Save two-line draft synchronizes £600 list and draft', {
  summary: session.state.invoice_015_summary, view: session.state.invoice_015_view,
  draft: find('invoice_multiline_draft', 'paragraph_2096').props.text, rows: rowText(list('invoices', session), session),
}, session.state.invoice_015_summary === 'Draft · £600.00')

// Partial repair checks and draft retirement after alternate save.
session = field(initial(), 'invoice_new', 'finance-invoice-notes', 'Invoice-specific note')
session = execute(session, 'invoice_new', 'button_942').session
const notesSaved = session.records.invoiceNotes
session = field(session, 'invoice_new', 'finance-invoice-notes', 'Discard me')
session = command(session, 'invoice_new', 'finance-discard-invoice', 'invoice_new').session
record('notes-save-discard', 'Notes save, preview and scoped discard work', {
  notesSaved, restored: session.fields['invoice_new:finance-invoice-notes'], preview: text('invoice_preview', session).includes(notesSaved),
}, session.fields['invoice_new:finance-invoice-notes'] === notesSaved && text('invoice_preview', session).includes(notesSaved))
session = command(session, 'invoice_draft', 'finance-delete-draft-confirm', 'invoices').session
record('draft-delete', 'Confirmed draft is removed and normal reopening is retired', {
  normalDestination: resolveFinanceDestination('invoice_draft', session), rows: rowText(list('invoices', session), session),
}, !rowText(list('invoices', session), session).some(row => row.includes('INV-015')))
session = execute(session, 'invoices', 'button_6764').session
session = execute(session, 'invoice_new', 'button_2075').session
session = execute(session, 'invoice_lines', 'button_2091').session
record('save-after-delete', 'Saving two-line draft restores ordinary list reachability', {
  deleted: session.state.draft_deleted, rows: rowText(list('invoices', session), session),
  normalDestination: resolveFinanceDestination('invoice_draft', session),
}, rowText(list('invoices', session), session).some(row => row.includes('INV-015')))

// Save-lines omits status, even though New invoice is an ordinary entry after issuing the fixture.
session = execute(initial(), 'invoice_issue', confirmIssue.id).session
session = execute(session, 'invoices', 'button_6764').session
session = execute(session, 'invoice_new', 'button_2075').session
session = execute(session, 'invoice_lines', 'button_2091').session
const invoiceRow = financeRecordNodes(list('invoices', session).screen, session.state).find(node =>
  financeNodeText(node, session.state).includes('INV-015'))
record('save-after-issue', 'Save two-line draft and its list doorway agree on Draft status', {
  view: session.state.invoice_015_view, status: session.state.invoice_015_status, summary: session.state
    .invoice_015_summary,
  clickedDestination: applyFinanceCommand(session, { screen: 'invoices', nodeId: invoiceRow.id,
    actions: invoiceRow.interaction }).destination,
}, session.state.invoice_015_status === 'draft')

// Preview is offered before Save, but notes are projected only from the last saved record.
session = field(initial(), 'invoice_new', 'finance-invoice-notes', 'Unsaved preview note')
transition = execute(session, 'invoice_new', 'button_943')
record('notes-preview-before-save', 'Preview invoice includes the note currently being edited', {
  destination: transition.destination, previewHasNote: text(transition.destination, transition.session).includes('Unsaved preview note'),
}, text(transition.destination, transition.session).includes('Unsaved preview note'))

session = field(initial(), 'invoice_new', 'input_930', 'INV-KEEP-EDITING')
transition = execute(session, 'invoice_new', 'button_6821')
const kept = execute(transition.session, transition.destination, 'button_1746')
record('team-switch-keep-editing', 'Keep editing returns to the originating invoice editor', {
  doorway: transition.destination, keptDestination: kept.destination,
  retainedReference: kept.session.fields['invoice_new:input_930'],
}, kept.destination === 'invoice_new')

session = field(initial(), 'invoices', 'input_906', 'inv-014')
const clearedSession = applyFinanceCommand(session, { screen: 'invoices', nodeId: 'finance-clear-search', actions: [
  { type: 'set_state', stateKey: 'finance_search_invoices', value: '' }, { type: 'navigation', targetRoute: 'invoices' },
] }).session
record('main-search-and-clear', 'Ordinary search is case insensitive and its generated Clear search restores all four records', {
  searched: rowText(list('invoices', session), session),
  clearedCount: list('invoices', clearedSession).pagination.total,
}, list('invoices', session).pagination.total === 1 && list('invoices', clearedSession).pagination.total === 4)

mkdirSync(output, { recursive: true })
const report = { revision, repository, node: process.version, method: 'Pinned pure reducers/projections; no DOM/browser or upstream execution',
  modules: [...modules.keys()], results }
writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
for (const result of results) console.log(JSON.stringify(result))
console.log(`Observed ${results.length} cases; ${results.filter(result => result.pass).length} expectations passed; evidence ${output}`)
process.exitCode = results.some(result => !result.pass) ? 1 : 0
