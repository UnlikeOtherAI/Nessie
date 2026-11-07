import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'

// No checkout source imports or dependency directory: every product byte comes from git show at TARGET.
const TARGET = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const REPO = process.env.FINANCE_REVIEW_REPO
  ?? String.raw`C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`
const OUTPUT = process.env.FINANCE_REVIEW_OUTPUT
  ?? String.raw`D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\11-statement-import`
const ROOT = 'admin/src/components/features/finance/'
const ownedPages = `import_confirm import_confirm_corrected import_corrected import_currency_error
import_debit_credit import_duplicate_done import_duplicate_included import_duplicates import_errors
import_eur import_eur_done import_excluded_confirm import_excluded_done import_mapping import_preview
import_result import_result_corrected import_row_excluded import_saved_mapping import_sheet import_template
import_uncertain import_undo import_undo_result import_upload imported_cleaner_locked`.split(/\s+/)
const hashes = {}
const read = name => {
  const text = execFileSync('git', ['-C', REPO, 'show', `${TARGET}:${name}`],
    { encoding: 'utf8', maxBuffer: 40 * 1024 * 1024 })
  hashes[name] = createHash('sha256').update(text).digest('hex')
  return text
}
assert.equal(execFileSync('git', ['-C', REPO, 'rev-parse', `${TARGET}^{commit}`],
  { encoding: 'utf8' }).trim(), TARGET)
const desktop = JSON.parse(read(`${ROOT}data/desktop.json`))
const mobile = JSON.parse(read(`${ROOT}data/mobile.json`))
const defaults = JSON.parse(read(`${ROOT}data/manifest.json`)).defaults
const context = vm.createContext({ console, Intl, TextEncoder, TextDecoder, atob, btoa, Blob })
const cache = new Map()
const load = name => {
  if (cache.has(name)) return cache.get(name)
  const source = stripTypeScriptTypes(read(name), { mode: 'strip' })
  const mod = new vm.SourceTextModule(source, { context, identifier: name })
  cache.set(name, mod)
  return mod
}
const linker = (specifier, referring) => {
  assert.ok(specifier.startsWith('./'), `Unexpected dependency ${specifier}`)
  return load(path.posix.normalize(path.posix.join(path.posix.dirname(referring.identifier), specifier)) + '.ts')
}
const api = async name => {
  const mod = load(ROOT + name + '.ts')
  if (mod.status === 'unlinked') await mod.link(linker)
  if (mod.status === 'linked') await mod.evaluate()
  return mod.namespace
}
const { applyFinanceCommand, resolveFinanceDestination } = await api('finance-transition')
const { initialFinanceRecords } = await api('finance-records')
const { projectFinanceRecords } = await api('finance-record-presentation')
const { setFinanceSearch, presentFinanceList } = await api('finance-search')
const { financePresentation } = await api('mock-presentation')
const { financeInventory } = await api('finance-inventory')
const { boundProps, visibleNode } = await api('mock-types')
const { financeRecordNodes, financeNodeText } = await api('finance-collections')
const initial = () => ({ state: { ...defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const nodes = list => (list ?? []).flatMap(node => [node, ...nodes(node.children)])
const project = (screen, session, phone = false) => {
  const screens = financeInventory(desktop, phone ? mobile : undefined)
  return presentFinanceList(projectFinanceRecords(screens[`${phone ? 'm_' : ''}${screen}`], screen, session),
    screen, session, screens, { empty: 'No matches', clear: 'Clear', count: n => `${n} matches` }).screen
}
const shown = (screen, session) => financePresentation(project(screen, session)).content
const node = (screen, id, session) => {
  const result = nodes(shown(screen, session)).find(item => item.id === id)
  assert.ok(result, `${screen}:${id} missing`)
  return result
}
const click = (screen, id, session) => applyFinanceCommand(session,
  { screen, nodeId: id, actions: node(screen, id, session).interaction ?? [] })
const fill = (screen, id, value, session) => setFinanceSearch(session, screen, id, value)
const text = (screen, session) => nodes(shown(screen, session)).filter(n => visibleNode(n, session.state))
  .map(n => JSON.stringify(boundProps(n, session.state))).join('\n')
const movementCount = session => Object.keys(session.records.movements).length
const results = []
const record = (id, expected, actual, passes) => results.push({ id, expected, actual, passes })

let five = click('import_confirm', 'button_1273', initial()).session
let six = click('import_confirm_corrected', 'button_3247', initial()).session
record('default-commit', '5 local movements', movementCount(five), movementCount(five) === 5)
record('corrected-default-commit', '6 local movements', movementCount(six), movementCount(six) === 6)
const repeat = click('import_confirm', 'button_1273', five).session
record('same-default-repeat', '5 movements; repeated default confirmation does not append',
  movementCount(repeat), movementCount(repeat) === 5)
record('receipt-state-independent', 'Import does not change receipt state',
  five.state.office_ready, five.state.office_ready === defaults.office_ready)
for (const [screen, id, expectedCount] of [['import_eur', 'button_2258', 1],
  ['import_duplicate_included', 'button_3254', 6], ['import_excluded_confirm', 'button_3484', 5],
  ['import_uncertain', 'button_1284', 5]]) {
  const result = click(screen, id, initial())
  record(`commit-${screen}`, `${expectedCount} movements matching success`,
    { destination: result.destination, movements: movementCount(result.session) },
    movementCount(result.session) === expectedCount)
}
const undone = click('import_undo', 'button_1294', five)
record('undo', 'Only retained cleaner remains',
  { destination: undone.destination, ids: Object.keys(undone.session.records.movements) },
  movementCount(undone.session) === 1 && Boolean(undone.session.records.movements['import-cleaners']))
const kept = click('import_undo', 'button_1295', five)
record('keep-all', 'Keep all leaves 5', movementCount(kept.session), movementCount(kept.session) === 5)
const selectedEuro = fill('import_upload', 'select_1204', 'Euro account · EUR', initial())
const uploadedEuro = click('import_upload', 'button_1207', selectedEuro)
const euroResult = click('import_confirm', 'button_1273', uploadedEuro.session).session
record('destination-account', 'Selected Euro account affects preview/commit or blocks incompatible GBP import',
  { next: uploadedEuro.destination, preview: node('import_preview', 'paragraph_1228', selectedEuro).props.text,
    committedAccounts: [...new Set(Object.values(euroResult.records.movements).map(m => `${m.account}/${m.currency}`))] },
  Object.values(euroResult.records.movements).every(m => m.account === 'Euro account' && m.currency === 'EUR'))
for (const date of ['2026-10-31', '']) {
  let session = fill('import_errors', 'input_1254', date, initial())
  const corrected = click('import_errors', 'button_1255', session)
  session = click('import_confirm_corrected', 'button_3247', corrected.session).session
  record(`correction-${date || 'empty'}`, date ? 'Chosen 31 October survives' : 'Empty correction stays invalid',
    { destination: corrected.destination, preview: node('import_corrected', 'paragraph_3240', session).props.text,
      committed: session.records.movements['import-unknown'] },
    date ? session.records.movements['import-unknown']?.date === date : corrected.destination === 'import_errors')
}
let mapping = initial()
for (const [id, value] of [['select_1209', 'Value date'], ['select_1210', 'MM/DD/YYYY'],
  ['select_1212', 'Debit / Credit'], ['select_1213', 'Comma: 120,50'],
  ['select_1215', 'Payee'], ['select_1216', 'Transaction ID']]) mapping = fill('import_mapping', id, value, mapping)
const mapped = click('import_mapping', 'button_1219', mapping)
record('mapping-consumed', 'Selected mapping changes sample/readiness or routes to debit/credit substep',
  { destination: mapped.destination, sample: node('import_mapping', 'table_1218', mapped.session).props.rows,
    previewChanged: text('import_preview', mapped.session) !== text('import_preview', initial()) },
  mapped.destination === 'import_debit_credit' || text('import_preview', mapped.session) !== text('import_preview', initial()))
let sheet = fill('import_sheet', 'select_2249', 'EUR account', initial())
sheet = fill('import_sheet', 'select_2250', '3', sheet)
const sheetResult = click('import_sheet', 'button_2252', sheet)
record('worksheet-consumed', 'EUR/header 3 changes preview',
  { destination: sheetResult.destination, preview: node('import_sheet', 'paragraph_2251', sheetResult.session).props.text },
  node('import_sheet', 'paragraph_2251', sheetResult.session).props.text.includes('EUR account'))
let template = fill('import_template', 'input_1222', 'October export', mapping)
template = click('import_template', 'button_1224', template).session
record('save-mapping', 'Saved mapping list contains October export and chosen mapping',
  { list: node('import_saved_mapping', 'text_2234', template).props.text, recordKeys: Object.keys(template.records) },
  text('import_saved_mapping', template).includes('October export'))
let changed = fill('import_mapping', 'select_1210', 'YYYY-MM-DD', template)
changed = click('import_saved_mapping', 'section_2239', changed).session
record('apply-mapping', 'Saved MM/DD/YYYY mapping replaces later YYYY-MM-DD draft',
  changed.fields['import_mapping:select_1210'], changed.fields['import_mapping:select_1210'] === 'MM/DD/YYYY')
const canceled = click('import_template', 'button_1225',
  fill('import_template', 'input_1222', 'Discard this', initial())).session
record('cancel-template', 'Cancel discards unsaved template name',
  canceled.fields['import_template:input_1222'], canceled.fields['import_template:input_1222'] === undefined)
const selectExcluded = fill('import_duplicates', 'select_1266', 'Keep excluded', initial())
const included = click('import_duplicates', 'button_3258', selectExcluded)
record('duplicate-decision', 'Separate review respects or explicitly replaces Keep excluded',
  { destination: included.destination, retainedChoice: included.session.fields['import_duplicates:select_1266'] },
  included.destination !== 'import_duplicate_included')
const correctedToExcluded = click('import_errors', 'button_1256', six).session
record('completed-decisions-reopen', 'Ordinary preview retains completed batch and corrected/excluded row decisions',
  { preview: node('import_preview', 'paragraph_1228', correctedToExcluded).props.text,
    excludedCommitCount: movementCount(click('import_excluded_confirm', 'button_3484', correctedToExcluded).session) },
  node('import_preview', 'paragraph_1228', correctedToExcluded).props.text.includes('6 ready'))
const selectedCleaner = click('transactions', 'movement-import-cleaners', five).session
const officeLink = click('import_duplicates', 'section_1265', selectedCleaner)
record('duplicate-detail-identity', 'OfficeLab duplicate link opens OfficeLab OL-1082',
  { destination: officeLink.destination, heading: node('transaction', 'heading_6209', officeLink.session).props.text,
    rows: node('transaction', 'table_604', officeLink.session).props.rows },
  node('transaction', 'heading_6209', officeLink.session).props.text.includes('OfficeLab'))
record('imported-history', 'Imported cleaner History describes that movement/import',
  text('transaction_history', selectedCleaner), !text('transaction_history', selectedCleaner).includes('OL-1082'))
const cleaner = selectedCleaner.records.movements['import-cleaners']
record('retained-entry-consistency', 'Retained cleaner and ordinary cleaner share category/reconciliation/evidence',
  { movement: cleaner, ordinaryBadge: node('transaction', 'badge_603', selectedCleaner).props.text,
    retainedSummary: node('imported_cleaner_locked', 'paragraph_2835', selectedCleaner).props.text },
  cleaner.category === 'Cleaning' && node('transaction', 'badge_603', selectedCleaner).props.text.includes('reconciled'))
const originalOffice = financeRecordNodes(project('transactions', selectedCleaner), selectedCleaner.state)
  .find(n => !n.id.startsWith('movement-') && n.interaction?.some(a => a.targetRoute === 'transaction'))
assert.ok(originalOffice, 'Ordinary OfficeLab row missing from projected list')
const ordinary = click('transactions', originalOffice.id, selectedCleaner)
record('ordinary-list-clears-selection', 'Ordinary OfficeLab list row clears imported selection',
  ordinary.session.state.finance_movement, ordinary.session.state.finance_movement === '')
const rows = financeRecordNodes(project('transactions', five), five.state)
const cleanerRow = rows.find(n => n.id === 'movement-import-cleaners')
record('imported-row-readback', 'Default import row is inspectable with date/account/reference/amount',
  cleanerRow ? financeNodeText(cleanerRow, five.state) : null, Boolean(cleanerRow))
const noFile = click('import_upload', 'button_1207', initial())
record('empty-file', 'No file selection cannot claim a selected statement preview',
  { next: noFile.destination, selectedFilename: noFile.session.fields['import_upload:upload_1206'] ?? null },
  noFile.destination === 'import_upload')
let searched = fill('transactions', 'input_559', 'OfficeLab', initial())
searched = click('import_confirm', 'button_1273', searched).session
const viewImported = click('import_result', 'button_1277', searched)
const filteredRows = financeRecordNodes(project('transactions', viewImported.session), viewImported.session.state)
record('view-imported-retained-search', 'View imported transactions reveals the just-created rows',
  { destination: viewImported.destination, query: viewImported.session.state.finance_search_transactions,
    visibleImportedRows: filteredRows.filter(n => n.id.startsWith('movement-import-')).length },
  filteredRows.some(n => n.id.startsWith('movement-import-')))
const inbound = Object.fromEntries(['import_sheet', 'import_uncertain'].map(target => [target, []]))
const targets = n => [...(n.interaction ?? []).filter(a => a.type === 'navigation').map(a => a.targetRoute),
  ...(n.props?.tabs ?? []).map(tab => tab.route), ...(n.props?.items ?? []).map(item => item.route)]
  .filter(Boolean).map(route => route.replace(/^m_/, ''))
for (const screen of Object.keys(desktop).filter(id => !id.startsWith('review_'))) {
  for (const n of nodes(shown(screen, initial()))) {
    for (const target of targets(n)) if (Object.hasOwn(inbound, target))
      inbound[target].push(`${screen}:${n.id}`)
  }
}
record('ordinary-recovery-doorways', 'Worksheet choice has an ordinary file-driven doorway; unknown-result scenario is qualified',
  inbound, inbound.import_sheet.length > 0)
const inventory = ownedPages.map(id => {
  const screen = project(id, initial())
  const body = nodes(financePresentation(screen).content)
  const fieldNodes = list => list.filter(n => ['input', 'select', 'upload', 'checkbox', 'textarea'].includes(n.component))
  const originalDesktop = nodes(desktop[id].content)
  const originalPhone = nodes(mobile[`m_${id}`].content)
  const desktopFields = new Set(fieldNodes(originalDesktop).map(n => n.id))
  const desktopTargets = new Set(originalDesktop.flatMap(targets))
  return { id, fields: body.filter(n => ['input', 'select', 'upload', 'checkbox', 'textarea'].includes(n.component))
    .map(n => ({ id: n.id, component: n.component, props: n.props })),
  actions: body.filter(n => n.interaction?.some(a => a.type === 'navigation'))
    .map(n => ({ id: n.id, label: n.props?.label, actions: n.interaction })),
  originalPhoneOnlyFields: fieldNodes(originalPhone).map(n => n.id).filter(id => !desktopFields.has(id)),
  originalPhoneOnlyBodyTargets: [...new Set(originalPhone.flatMap(targets))].filter(route => !desktopTargets.has(route)),
  phoneContext: mobile[`m_${id}`].context.map(n => ({ id: n.id, targets: targets(n) })),
  canonicalBodyMatchesPhone: JSON.stringify(financeInventory(desktop, mobile)[`m_${id}`].content)
    === JSON.stringify(desktop[id].content) }
})
const output = { target: TARGET, reportWorktree: process.cwd(), node: process.version,
  execution: 'Pinned pure TypeScript modules evaluated in memory; no React/browser/upstream execution',
  sourceHashes: hashes, pages: ownedPages, inventory, results,
  totals: { observations: results.length, expectedBehaviorsMet: results.filter(r => r.passes).length,
    expectedBehaviorsNotMet: results.filter(r => !r.passes).length } }
mkdirSync(OUTPUT, { recursive: true })
writeFileSync(path.join(OUTPUT, 'probe-results.json'), JSON.stringify(output, null, 2) + '\n')
console.log(JSON.stringify({ target: TARGET, output: OUTPUT, totals: output.totals,
  observations: results.map(({ id, passes, actual }) => ({ id, passes, actual })) }, null, 2))
