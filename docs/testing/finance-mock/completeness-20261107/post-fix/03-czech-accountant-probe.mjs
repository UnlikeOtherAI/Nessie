// Read-only, dependency-free probes of the integrated Git objects. No browser/server.
// Run from this checkout: node --experimental-vm-modules <this-file> <external-output-dir>
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'

const revision = '9d63a5afad76c23fcf645a61e331caa6f3c193d0'
const tree = 'd89e829416273a90f5acbd83c0fdf240094652a4'
const repository = process.cwd()
const output = process.argv[2]
assert(output && path.isAbsolute(output) && !path.resolve(output).startsWith(repository), 'External output required')
const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8', maxBuffer: 40 * 1024 * 1024 })
assert.equal(git('rev-parse', `${revision}^{tree}`).trim(), tree)
const root = 'admin/src/components/features/finance/'
const read = name => git('show', `${revision}:${name}`)
const context = vm.createContext({ console, Intl, Blob, File, structuredClone, TextDecoder, TextEncoder,
  URL, Date, Uint8Array, atob, btoa })
const modules = new Map()
const moduleFor = name => {
  if (!modules.has(name)) {
    const source = read(name)
    modules.set(name, name.endsWith('.json')
      ? new vm.SyntheticModule(['default'], function () { this.setExport('default', JSON.parse(source)) },
        { context, identifier: name })
      : new vm.SourceTextModule(stripTypeScriptTypes(source, { mode: 'transform' }), { context, identifier: name }))
  }
  return modules.get(name)
}
const load = async name => {
  const module = moduleFor(root + name + '.ts')
  if (module.status === 'unlinked') await module.link((specifier, referring) => {
    assert(specifier.startsWith('.'), `Unexpected external dependency ${specifier}`)
    const file = path.posix.normalize(path.posix.join(path.posix.dirname(referring.identifier), specifier))
    return moduleFor(/\.(json|ts)$/.test(file) ? file : `${file}.ts`)
  })
  if (module.status === 'linked') await module.evaluate()
  return module.namespace
}
const records = await load('finance-records')
const transitions = await load('finance-transition')
const search = await load('finance-search')
const projection = await load('finance-record-presentation')
const business = await load('business-model')
const receipt = await load('receipt-model')
const reports = await load('report-model')
const exports = await load('agent-export-model')
const ledger = await load('ledger-model')
const reconciliation = await load('ledger-reconciliation')
const sourceFiles = await load('receipt-files')
const originals = await load('receipt-source')
const types = await load('mock-types')
const desktop = JSON.parse(read(root + 'data/desktop.json'))
const manifest = JSON.parse(read(root + 'data/manifest.json'))
const initial = () => ({ state: { ...manifest.defaults }, records: records.initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const nodes = items => (items ?? []).flatMap(node => [node, ...nodes(node.children)])
const projected = (screen, session) => projection.projectFinanceRecords(desktop[screen], screen, session, desktop)
const act = (session, screen, id) => {
  const view = projected(screen, session)
  const node = nodes([...view.content, ...view.context]).find(node => node.id === id)
  assert(node, `No current control ${screen}/${id}`)
  return transitions.applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
const field = (session, screen, id, value) => search.setFinanceSearch(session, screen, id, value)
const fields = (session, screen, values) => Object.entries(values)
  .reduce((current, [id, value]) => field(current, screen, id, value), session)
const visible = (items, session) => (items ?? []).flatMap(node => !types.visibleNode(node, session.state) || node.pane
  ? [] : [node, ...visible(node.children, session)])
const facts = (screen, session) => visible(projected(screen, session).content, session).map(node => ({
  id: node.id, component: node.component, props: types.boundProps(node, session.state), interaction: node.interaction,
}))
const results = []
const record = (id, observed) => results.push({ id, observed })
const scope = { from: '2026-10-01', to: '2026-11-30', currency: 'CZK', timezone: 'Europe/Prague', yearStart: 'January' }

// Ordinary manual receipt, arithmetic validation, committed readback and cancellation.
let session = act(initial(), 'receipts', 'receipt-add-manual').session
session = fields(session, 'receipt_manual', { input_307: 'Czech supplier', input_308: 'CZ-2026-11',
  input_309: '2026-11-03', select_310: 'CZK — Czech koruna', input_312: '100.00', input_313: '21.00',
  input_314: '121.00', select_315: 'Office supplies' })
let result = act(session, 'receipt_manual', 'button_320')
session = result.session
const manualId = session.records.receipts.selectedId
const manual = session.records.receipts.byId[manualId]
assert.equal(manual.values.total, '121.00')
assert.equal(manual.values.currency.slice(0, 3), 'CZK')
record('czk-manual-save', { destination: result.destination, id: manualId, record: manual,
  readback: facts(result.destination, session) })
session = fields(session, 'receipt_review', { input_291: '100.00', input_292: '21.00', input_293: '120.00' })
result = act(session, 'receipt_review', 'button_302')
assert.notEqual(result.session.records.receipts.byId[manualId].status, 'Ready')
record('receipt-invalid-total', { destination: result.destination,
  draft: result.session.records.receipts.drafts[manualId] })
session = fields(result.session, 'receipt_review', { input_293: '121.00' })
result = act(session, 'receipt_review', 'button_302')
session = result.session
assert.equal(session.records.receipts.byId[manualId].status, 'Ready')
session = field(session, 'receipt_edit_ready', 'input_382', '999.00')
result = act(session, 'receipt_edit_ready', 'button_388')
assert.equal(result.session.records.receipts.byId[manualId].values.total, '121.00')
record('receipt-cancel', { id: manualId, total: result.session.records.receipts.byId[manualId].values.total })

// A valid CZK invoice still has only the authored UK VAT choices.
session = fields(initial(), 'invoice_new', { select_934: 'CZK', input_937: '100.00', input_936: '1' })
result = act(session, 'invoice_new', 'button_942')
assert.equal(result.session.records.business.invoices.inv015.currency, 'CZK')
record('invoice-czk-default-tax', { saved: result.session.records.business.invoices.inv015,
  totals: business.invoiceTotals(result.session.records.business.invoices.inv015),
  taxControls: facts('invoice_new', session).filter(node => node.id === 'select_939') })
session = field(session, 'invoice_new', 'select_939', '21% VAT')
result = act(session, 'invoice_new', 'button_942')
assert.equal(result.session.records.business.error, 'invoiceLine')
record('invoice-unsupported-21', { destination: result.destination, error: result.session.records.business.error })

// Normal rate editor cannot repair a GBP source in a CZK report.
session = fields(initial(), 'exchange_rate_edit', { select_1464: 'GBP', select_1465: 'CZK', input_1467: '2026-11-02',
  input_1468: '29.00', input_1469: 'Accountant supplied' })
result = act(session, 'exchange_rate_edit', 'button_1471')
assert.equal(result.destination, 'exchange_rate_edit')
assert.equal(result.session.records.rates.length, 0)
record('gbp-czk-rate-rejected', { error: result.session.records.settings.rateEditor,
  controls: facts('exchange_rate_edit', result.session).filter(node => ['select_1464', 'select_1465'].includes(node.id)),
  report: reports.selectFinanceReportSnapshot(result.session, scope) })
session = fields(initial(), 'exchange_rate_edit', { select_1464: 'EUR', select_1465: 'CZK', input_1467: '2026-11-02',
  input_1468: '25.00', input_1469: 'Accountant supplied example' })
result = act(session, 'exchange_rate_edit', 'button_1471')
assert.equal(result.session.records.rates[0].rate, '25.00')
const converted = reports.selectFinanceReportSnapshot(result.session, scope).sources.find(row => row.movementId === 'eur-cloud')
assert.equal(converted.convertedMinor, -72500)
record('eur-czk-supported', converted)

// Credits do change the obligation, but create no independent tax-document record.
session = fields(initial(), 'invoice_credit', { input_1023: '120.00', input_1024: 'Price correction' })
result = act(session, 'invoice_credit', 'button_1026')
result = act(result.session, 'invoice_credit_review', 'button_1774')
session = result.session
assert.equal(session.records.business.invoices.inv014.credit, 12000)
assert(!facts('invoice_credit_review', session).some(node => node.id === 'button_1774'))
record('credit-obligation-and-identity', { invoice: session.records.business.invoices.inv014,
  balance: business.settlements(session, 'inv014'), businessKeys: Object.keys(session.records.business),
  readback: facts('invoice_history', session) })

// Reconciliation silently absorbs an unreconciled prior-month entry into opening.
session = fields(initial(), 'transaction_new', { select_617: 'Expense', input_618: 'Late October fee',
  select_619: 'Main account · GBP', input_621: '10.00', input_622: '2026-10-31',
  select_624: 'Office supplies', input_625: 'LATE-OCT' })
session = act(session, 'transaction_new', 'button_634').session
const lateId = session.records.ledger.selectedMovementId
const prior = session.records.ledger.statements['statement-october']
const close = ledger.ledgerAmount(ledger.accountBalanceMinor(session, 'main', '2026-11-03'), 'GBP')
session = fields(session, 'reconcile', { input_829: '2026-11-03', input_830: close })
session = act(session, 'reconcile', 'button_834').session
session = act(session, 'reconcile_match', 'button_2652').session
const beforeComplete = reconciliation.selectedStatement(session)
const candidates = reconciliation.statementCandidates(session, beforeComplete)
assert(!candidates.some(row => row.id === lateId))
assert.equal(reconciliation.statementDifference(session), 0)
session = act(session, 'reconcile_ready', 'button_869').session
const completed = reconciliation.selectedStatement(session)
assert.equal(completed.status, 'complete')
assert.notEqual(completed.opening, prior.closing)
record('prior-month-reconciliation', { lateId, late: ledger.financeMovement(session, lateId), priorClosing: prior.closing,
  completed, unreconciledCount: reconciliation.accountUnreconciledCount(session, 'main'),
  readback: facts('statement', session) })

// Actual picked bytes survive; exports omit joins, lines, history and originals.
session = initial()
const bytes = new TextEncoder().encode('%PDF-1.4\nCzech evidence probe\n%%EOF\n')
const file = new File([bytes], 'doklad.pdf', { type: 'application/pdf' })
const choice = await sourceFiles.inspectReceiptFile(file, 'czech-probe-source')
assert(!choice.error)
const current = session.records.receipts.byId.office
session = receipt.putReceipt(session, { ...current, sources: [choice.source], sourceId: choice.source.id, status: 'Ready' })
const original = originals.receiptOriginal(session, 'receipt_source', desktop)
assert.deepEqual(Buffer.from(await original.blob.arrayBuffer()), Buffer.from(bytes))
session.records.agents.exportDraft = { scope: 'Ready receipts matching this filter', format: 'JSON',
  columns: 'All columns', origin: 'agent_request' }
let exported = exports.captureFinanceExport(session)
assert(exported.ok)
let selected = exports.selectedFinanceExport(exported.session)
assert(selected.blob)
const json = JSON.parse(await selected.blob.text())
const office = json.rows.find(row => row.id === 'office')
assert(office)
assert(!('movementId' in office) && !('lines' in office) && !('history' in office) && !('sources' in office))
record('receipt-export-content', { office, originalBytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'), snapshotKeys: Object.keys(json) })
writeFileSync(path.join((mkdirSync(output, { recursive: true }), output), 'receipts.json'), await selected.blob.text())
session.records.agents.exportDraft = { scope: 'Current report', format: 'CSV', columns: 'All columns', origin: 'reports',
  report: reports.selectFinanceReportSnapshot(session) }
exported = exports.captureFinanceExport(session)
selected = exports.selectedFinanceExport(exported.session)
const csv = await selected.blob.text()
assert(csv.includes('sourceId') && csv.includes('originalCurrency'))
assert(!csv.includes('"reference"') && !csv.includes('receiptId') && !csv.includes('statement-november'))
writeFileSync(path.join(output, 'cash.csv'), csv)
record('cash-export-content', { header: csv.split('\r\n')[0], snapshot: selected.snapshot,
  formulaNeutralization: exports.financeCsvCell('=SUM(A1:A2)') })

mkdirSync(output, { recursive: true })
writeFileSync(path.join(output, 'results.json'), JSON.stringify({ revision, tree, repository,
  host: process.env.COMPUTERNAME, node: process.version, sourceModules: [...modules.keys()], results }, null, 2) + '\n')
console.log(JSON.stringify({ revision, tree, cases: results.map(row => row.id), output }, null, 2))
