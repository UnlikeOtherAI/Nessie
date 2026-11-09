import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

// No dependencies, browser, services, mutable source imports or upstream execution.
const revision = '9d63a5afad76c23fcf645a61e331caa6f3c193d0'
const tree = 'd89e829416273a90f5acbd83c0fdf240094652a4'
const repository = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const read = path => execFileSync('git', ['-C', repository, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
assert.equal(execFileSync('git', ['rev-parse', `${revision}^{tree}`], { encoding: 'utf8' }).trim(), tree)
const root = 'admin/src/components/features/finance/'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('nessieuk:')) return { url: specifier, shortCircuit: true }
    if (context.parentURL?.startsWith('nessieuk:') && specifier.startsWith('./')) {
      return { url: new URL(specifier + (specifier.endsWith('.ts') ? '' : '.ts'), context.parentURL).href,
        shortCircuit: true }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.startsWith('nessieuk:')) return next(url, context)
    return { format: 'module', source: stripTypeScriptTypes(read(new URL(url).pathname.slice(1)),
      { sourceUrl: url }), shortCircuit: true }
  },
})
const load = name => import(`nessieuk:/${root}${name}.ts`)
const { initialFinanceRecords } = await load('finance-records')
const { applyFinanceCommand } = await load('finance-transition')
const { projectFinanceRecords } = await load('finance-record-presentation')
const { setFinanceSearch } = await load('finance-search')
const { selectFinanceReportSnapshot } = await load('report-model')
const { financeMovement, financeMovements, selectLedgerMovement } = await load('ledger-model')
const { invoiceTotals, validateInvoice, settlements } = await load('business-model')
const { selectedStatement, statementCandidates, accountUnreconciledCount } = await load('ledger-reconciliation')
const { financeExportText, buildFinanceExport, selectedFinanceExport } = await load('agent-export-model')
const { visibleNode } = await load('mock-types')
const desktop = JSON.parse(read(root + 'data/desktop.json'))
const defaults = JSON.parse(read(root + 'data/manifest.json')).defaults
const initial = () => ({ state: { ...defaults }, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })
const nodes = (items, session) => items.flatMap(node => node.pane || !visibleNode(node, session.state)
  ? [] : [node, ...nodes(node.children ?? [], session)])
const projected = (session, screen) => projectFinanceRecords(desktop[screen], screen, session, desktop)
const content = (session, screen) => {
  const page = projected(session, screen)
  return [...nodes(page.content, session), ...nodes(page.context, session)]
}
const click = (session, screen, id) => {
  const node = content(session, screen).find(item => item.id === id)
  assert.ok(node, `No projected control ${screen}:${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
const field = setFinanceSearch
const results = []
const observe = (id, facts) => { results.push({ id, ...facts }); console.log(JSON.stringify(results.at(-1))) }
if (process.argv.includes('--inventory')) {
  for (const page of ['invoices', 'invoice_draft', 'invoice_issue', 'invoice_new', 'invoice_credit',
    'invoice_credit_review', 'transaction', 'expense_correction', 'reporting_preferences', 'reports']) {
    console.log(page, JSON.stringify(content(initial(), page).filter(n => n.interaction?.length
      || ['input', 'select'].includes(n.component)).map(n => ({ id: n.id, props: n.props, actions: n.interaction }))))
  }
  process.exit(0)
}

// Complete matching, then use the projected locked-transaction correction doorway.
let session = selectLedgerMovement(initial(), 'office')
session = click(session, 'reconcile', 'button_834').session
session = click(session, 'reconcile_match', 'button_2652').session
session = click(session, 'reconcile_ready', 'button_869').session
assert.equal(selectedStatement(session, 'main').status, 'complete')
const locked = click(session, 'transaction', 'button_612')
assert.equal(locked.destination, 'locked_transaction')
session = locked.session
const cashQuery = { from: '2026-11-01', to: '2026-11-30', currency: 'GBP',
  timezone: 'Europe/London', yearStart: 'January', accountIds: ['main'] }
const before = selectFinanceReportSnapshot(session, cashQuery)
session = click(session, 'locked_transaction', 'button_898').session
session = field(session, 'expense_correction', 'input_3228', '132.00')
session = field(session, 'expense_correction', 'input_3229', 'Correct supplier charge')
session = click(session, 'expense_correction', 'button_3231').session
const correction = click(session, 'expense_correction_review', 'button_3234')
session = correction.session
const after = selectFinanceReportSnapshot(session, cashQuery)
const adjustment = financeMovements(session).find(row => row.correctionOf === 'office')
assert.equal(adjustment.amount, '-12.00')
assert.equal(after.totals.spendingMinor, before.totals.spendingMinor)
assert.equal(after.balances.find(row => row.accountId === 'main').minor,
  before.balances.find(row => row.accountId === 'main').minor - 1200)
assert.ok(after.exclusions.some(row => row.movementId === adjustment.id && row.reason === 'adjustment'))
assert.equal(after.totals.complete, true)
observe('UK-P01', { destination: correction.destination, correction: adjustment,
  spendingBefore: before.totals.spendingMinor, spendingAfter: after.totals.spendingMinor,
  mainBalanceBefore: before.balances.find(row => row.accountId === 'main').minor,
  mainBalanceAfter: after.balances.find(row => row.accountId === 'main').minor,
  exclusions: after.exclusions, complete: after.totals.complete })
const repeated = click(session, 'expense_correction_review', 'button_3234').session
assert.equal(financeMovements(repeated).length, financeMovements(session).length)
observe('UK-P02', { repeatedConfirmationAddsNoCash: true, original: financeMovement(session, 'office') })

// Reachable invoice inputs are captured by Save; a second supply date/customer address is absent.
session = initial()
session = click(session, 'invoices', 'button_6764').session
session = field(session, 'invoice_new', 'select_934', 'EUR')
session = click(session, 'invoice_new', 'button_942').session
session = click(session, 'invoice_draft', 'button_958').session
session = click(session, 'invoice_issue', 'button_969').session
let invoice = session.records.business.invoices.inv015
assert.equal(invoice.currency, 'EUR')
assert.equal(invoice.status, 'issued')
assert.equal(validateInvoice(invoice), undefined)
const invoiceNodes = content(session, 'invoice_issued_preview')
observe('UK-P03', { saved: invoice, totals: invoiceTotals(invoice),
  previewFacts: invoiceNodes.filter(n => n.component === 'table').map(n => n.props),
  editorFields: content(session, 'invoice_new').filter(n => ['input', 'select', 'textarea'].includes(n.component))
    .map(n => ({ id: n.id, props: n.props })) })
const reduced = structuredClone(invoice)
reduced.lines[0].tax = '5% VAT'
assert.equal(validateInvoice(reduced), 'invoiceLine')
observe('UK-P04', { fivePercentRejected: true, authoredTaxOptions:
  content(initial(), 'invoice_new').find(n => n.id === 'select_939')?.props?.options })

session = initial()
session = field(session, 'invoice_credit', 'input_1023', '120.00')
session = field(session, 'invoice_credit', 'input_1024', 'Returned goods')
session = click(session, 'invoice_credit', 'button_1026').session
session = click(session, 'invoice_credit_review', 'button_1774').session
assert.equal(session.records.business.invoices.inv014.credit, 12000)
observe('UK-P05', { creditedInvoice: session.records.business.invoices.inv014,
  balance: settlements(session, 'inv014'), creditDraft: session.records.business.creditDraft })

session = initial()
session = field(session, 'reporting_preferences', 'select_1443', 'April')
session = click(session, 'reporting_preferences', 'button_1445').session
const year = selectFinanceReportSnapshot(session, { from: '2026-04-06', to: '2027-04-05', currency: 'GBP',
  timezone: 'Europe/London', yearStart: session.records.settings.preferences.yearStart })
assert.deepEqual(year.financialYear, { from: '2027-04-01', to: '2028-03-31' })
observe('UK-P06', { preferences: session.records.settings.preferences, scope: year.scope,
  displayedFinancialYear: year.financialYear })

session = initial()
const receipt = session.records.receipts.byId.office
const snapshot = { kind: 'receipts', scope: { from: '2026-11-01', to: '2026-11-30', filter: null },
  receiptIds: [receipt.id], rows: [{ id: receipt.id, revision: receipt.revision, status: receipt.status,
    values: receipt.values, sourceId: receipt.sourceId, filename: receipt.sources[0].filename }], exclusions: [] }
const csv = financeExportText({ snapshot, format: 'CSV', columns: 'All columns' })
assert.ok(csv.includes('"office"'))
assert.ok(!csv.includes('OfficeLab.pdf'))
const file = buildFinanceExport({ snapshot, format: 'JSON', columns: 'All columns', mime: 'application/json' })
assert.equal(file.status, 'ready')
assert.equal(await file.blob.text(), financeExportText(file))
observe('UK-P07', { csv, jsonKeys: Object.keys(JSON.parse(await file.blob.text()).rows[0]),
  receiptHasLines: receipt.lines.length, jsonIncludesLines: (await file.blob.text()).includes('"lines"'),
  jsonIncludesMovementId: (await file.blob.text()).includes('"movementId"'), blobBytes: file.blob.size })

const statement = selectedStatement(session, 'main')
const candidates = statementCandidates(session, statement)
const earlier = financeMovements(session).filter(row => row.accountId === 'main' && row.date < '2026-11-01')
assert.ok(earlier.some(row => row.id === 'harbour-income'))
assert.ok(!candidates.some(row => row.id === 'harbour-income'))
observe('UK-P08', { statement, candidateIds: candidates.map(row => row.id),
  earlierCashIds: earlier.map(row => row.id), unreconciledCount: accountUnreconciledCount(session, 'main') })

session = click(initial(), 'agent_request', 'button_1617').session
for (const id of Object.keys(session.records.receipts.byId)) {
  session = field(session, 'receipt_bulk', `collection-select:receipts:${id}`, 'false')
}
session = field(session, 'receipt_bulk', 'collection-select:receipts:office', 'true')
session = field(session, 'agent_export', 'select_1671', 'Only my selected receipts')
session = field(session, 'agent_export', 'input_1672', 'JSON')
const captured = click(session, 'agent_export', 'button_1675')
const exported = selectedFinanceExport(captured.session)
assert.equal(captured.destination, 'agent_export_done')
assert.deepEqual(exported.snapshot.receiptIds, ['office'])
assert.ok(exported.blob.size > 0)
observe('UK-P09', { destination: captured.destination, fileId: exported.id,
  snapshot: JSON.parse(await exported.blob.text()) })
session = click(initial(), 'agent_request', 'button_1617').session
session = field(session, 'agent_export', 'input_1672', 'PDF')
const refused = click(session, 'agent_export', 'button_1675')
assert.equal(refused.destination, 'agent_export')
assert.equal(refused.session.records.agents.error.key, 'unsupportedFormat')
observe('UK-P10', { unsupportedFormat: refused.session.records.agents.error,
  filesCreated: Object.keys(refused.session.records.agents.exports).length })

session = click(initial(), 'invoices', 'button_6764').session
session = field(session, 'invoice_new', 'input_930', 'INV-014')
session = click(session, 'invoice_new', 'button_942').session
session = click(session, 'invoice_draft', 'button_958').session
session = click(session, 'invoice_issue', 'button_969').session
assert.equal(session.records.business.invoices.inv015.status, 'issued')
assert.equal(session.records.business.invoices.inv015.reference, session.records.business.invoices.inv014.reference)
observe('UK-P11', { issuedIdsSharingReference: Object.values(session.records.business.invoices)
  .filter(row => row.status === 'issued' && row.reference === 'INV-014').map(row => row.id), reference: 'INV-014' })

const artifactDirectory = resolve(process.env.FINANCE_UK_EVIDENCE_DIR
  ?? `${process.env.TEMP}/nessie-finance-post-fix-uk-9d63a5af`)
assert.ok(!artifactDirectory.toLowerCase().startsWith(repository.toLowerCase()), 'Evidence must stay outside Git')
mkdirSync(artifactDirectory, { recursive: true })
const receiptPath = resolve(artifactDirectory, 'probe-results.json')
writeFileSync(receiptPath, JSON.stringify({ sourceRevision: revision, sourceTree: tree, repository,
  node: process.version, host: process.env.COMPUTERNAME, browser: false, results }, null, 2) + '\n')
console.log(`Evidence: ${receiptPath}`)
