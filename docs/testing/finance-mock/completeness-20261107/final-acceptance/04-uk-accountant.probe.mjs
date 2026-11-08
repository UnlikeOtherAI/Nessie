import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { registerHooks, stripTypeScriptTypes } from 'node:module'

// Bounded source reproduction. No dependencies, browser, services or mutable product imports.
const revision = '01e9a757f839c0704876459045950e82ffa0ef3d'
const tree = '03697eae645d44dbaf7554191985093060927432'
const repository = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const read = path => execFileSync('git', ['-C', repository, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
assert.equal(execFileSync('git', ['rev-parse', `${revision}^{tree}`], { encoding: 'utf8' }).trim(), tree)
const root = 'admin/src/components/features/finance/'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('nessieukfinal:')) return { url: specifier, shortCircuit: true }
    if (context.parentURL?.startsWith('nessieukfinal:') && specifier.startsWith('./')) return {
      url: new URL(specifier + '.ts', context.parentURL).href, shortCircuit: true }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.startsWith('nessieukfinal:')) return next(url, context)
    return { format: 'module', source: stripTypeScriptTypes(read(new URL(url).pathname.slice(1)),
      { sourceUrl: url }), shortCircuit: true }
  },
})
const load = name => import(`nessieukfinal:/${root}${name}.ts`)
const { initialFinanceRecords } = await load('finance-records')
const { applyFinanceCommand } = await load('finance-transition')
const { projectFinanceRecords } = await load('finance-record-presentation')
const { setBusinessField } = await load('business-record')
const { setFinanceSearch } = await load('finance-search')
const { invoiceCredits } = await load('credit-documents')
const { invoiceTotals, lineTotals } = await load('business-model')
const { selectFinanceReportSnapshot } = await load('report-model')
const { statementCandidates, selectedStatement, statementOpeningMinor } = await load('ledger-reconciliation')
const { selectedFinanceExport, financeExportText } = await load('agent-export-model')
const { visibleNode } = await load('mock-types')
const screens = JSON.parse(read(root + 'data/desktop.json'))
const defaults = JSON.parse(read(root + 'data/manifest.json')).defaults
const initial = () => ({ state: { ...defaults }, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })
const flatten = (nodes, session) => nodes.flatMap(node => node.pane || !visibleNode(node, session.state)
  ? [] : [node, ...flatten(node.children ?? [], session)])
const nodes = (session, screen) => {
  const page = projectFinanceRecords(screens[screen], screen, session, screens)
  return flatten([...page.content, ...page.context], session)
}
const click = (session, screen, id) => {
  const node = nodes(session, screen).find(item => item.id === id)
  assert.ok(node?.interaction?.length, `Missing projected action ${screen}:${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction })
}
const field = (session, screen, id, value) => {
  assert.ok(nodes(session, screen).some(item => item.id === id), `Missing projected field ${screen}:${id}`)
  return setBusinessField(session, screen, id, value) ?? setFinanceSearch(session, screen, id, value)
}
const fill = (session, screen, values) => Object.entries(values).reduce((s, [id, value]) => field(s, screen, id, value), session)
const observe = (id, facts) => console.log(JSON.stringify({ id, revision, ...facts }))

let session = click(initial(), 'invoices', 'button_6764').session
const invoiceId = session.records.business.selectedInvoiceId
session = fill(session, 'invoice_new', { input_930: 'UK-REVIEW', input_935: 'Sample item', input_936: '4', input_937: '100.00',
  select_939: '5% VAT', select_934: 'EUR', 'tax-document-regime': 'standard',
  'tax-document-jurisdiction': 'GB', 'tax-document-buyerAddress': '20 Client Street, London',
  'tax-document-supplyDate': '2026-10-30', 'tax-document-taxPoint': '2026-11-02',
  'tax-document-receivedDate': '2026-11-05', 'tax-document-taxPeriod': '2026-11' })
let result = click(session, 'invoice_new', 'button_942')
assert.equal(result.session.records.business.error, 'taxDocument')
session = fill(result.session, 'invoice_new', { 'tax-document-domesticTaxReviewed': 'true',
  'tax-document-domesticCurrency': 'GBP', 'tax-document-domesticTax': '17.01',
  'tax-document-conversionDate': '2026-11-02', 'tax-document-conversionRate': '0.85',
  'tax-document-conversionSource': 'Explicit review rate' })
assert.equal(click(session, 'invoice_new', 'button_942').session.records.business.error, 'taxDocument')
session = field(session, 'invoice_new', 'tax-document-domesticTax', '17.00')
session = click(session, 'invoice_new', 'button_942').session
assert.equal(session.records.business.error, undefined)
session = click(session, 'invoice_draft', 'button_958').session
session = click(session, 'invoice_issue', 'button_969').session
const original = structuredClone(session.records.business.invoices[invoiceId])
assert.equal(original.status, 'issued')
assert.equal(original.document.domesticTax, '17.00')
const invoiceTable = nodes(session, 'invoice_issued_preview').find(item => item.id === 'business-invoice-lines').props
assert.deepEqual(invoiceTable.columns.map(item => item.label), ['Line', 'Net', 'VAT', 'Total'])
assert.equal(invoiceTable.rows[0].c0, '4 × Sample item')
assert.ok(!JSON.stringify(invoiceTable).includes('5%'))
for (const [tax, expected] of [['5% VAT', 500], ['20% VAT', 2000], ['Zero rated', 0], ['Exempt', 0]]) {
  assert.equal(lineTotals({ id: 'probe', description: 'Supply', quantity: '1', price: '100.00', tax }).tax, expected)
}
observe('UK-AF-01', { invoiceId, totals: invoiceTotals(original), document: original.document,
  previewColumns: invoiceTable.columns, previewRows: invoiceTable.rows, residual: 'UK-01/UK-03 rate and unit-price readback' })

let wrongDomestic = click(initial(), 'invoices', 'button_6764').session
wrongDomestic = fill(wrongDomestic, 'invoice_new', { 'tax-document-regime': 'standard',
  'tax-document-jurisdiction': 'GB', 'tax-document-buyerAddress': '20 Client Street, London',
  'tax-document-supplyDate': '2026-11-02', 'tax-document-taxPoint': '2026-11-03',
  'tax-document-domesticTaxReviewed': 'true', 'tax-document-domesticCurrency': 'EUR',
  'tax-document-domesticTax': '108.00', 'tax-document-conversionDate': '2026-11-03',
  'tax-document-conversionRate': '1.2', 'tax-document-conversionSource': 'Wrong domestic denomination' })
wrongDomestic = click(wrongDomestic, 'invoice_new', 'button_942').session
assert.equal(wrongDomestic.records.business.error, undefined)
wrongDomestic = click(wrongDomestic, 'invoice_draft', 'button_958').session
wrongDomestic = click(wrongDomestic, 'invoice_issue', 'button_969').session
const wrongDocument = wrongDomestic.records.business.invoices[wrongDomestic.records.business.selectedInvoiceId]
assert.equal(wrongDocument.status, 'issued')
assert.equal(wrongDocument.currency, 'GBP')
assert.equal(wrongDocument.document.jurisdiction, 'GB')
assert.equal(wrongDocument.document.domesticCurrency, 'EUR')
assert.equal(wrongDocument.document.domesticTaxReviewed, 'true')
observe('UK-AF-06', { residual: 'UK-01/UK-03 domestic-currency validation', saved: wrongDocument.document })

// Reviewed line differences are monetary reductions. Original quantity 4 is not credited quantity 1.
const cash = structuredClone(session.records.movements)
const creditDoor = nodes(session, 'invoice_issued').find(item => item.interaction?.some(action =>
  ['invoice_cancel', 'invoice_credit'].includes(action.targetRoute)))
assert.ok(creditDoor)
result = click(session, 'invoice_issued', creditDoor.id)
session = result.session
if (result.destination === 'invoice_cancel') session = click(session, 'invoice_cancel', 'button_1020').session
session = fill(session, 'invoice_credit', { input_1023: '105.00', input_1024: 'One item returned',
  'credit-tax-reviewed': 'true', 'credit-net': '100.00', 'credit-tax': '5.00',
  'tax-document-regime': 'standard', 'tax-document-jurisdiction': 'GB',
  'tax-document-supplyDate': '2026-11-06', 'tax-document-taxPoint': '2026-11-07' })
assert.equal(click(session, 'invoice_credit', 'button_1026').destination, 'invoice_credit')
session = fill(session, 'invoice_credit', { 'tax-document-domesticTaxReviewed': 'true',
  'tax-document-domesticCurrency': 'GBP', 'tax-document-domesticTax': '4.25',
  'tax-document-conversionDate': '2026-11-07', 'tax-document-conversionRate': '0.85',
  'tax-document-conversionSource': 'Credit review rate' })
session = click(session, 'invoice_credit', 'button_1026').session
session = click(session, 'invoice_credit_review', 'button_1774').session
const credit = structuredClone(invoiceCredits(session, invoiceId)[0])
assert.ok(credit)
assert.deepEqual(credit.original, original)
assert.deepEqual(credit.lines, [{ originalLineId: 'design', netMinor: -10000, taxMinor: -500 },
  { originalLineId: 'handbook', netMinor: 0, taxMinor: 0 }])
assert.deepEqual(session.records.movements, cash)
assert.equal(credit.original.lines[0].quantity, '4')
assert.ok(!Object.keys(credit.lines[0]).some(key => /quantity/i.test(key)))
assert.ok(!nodes(session, 'invoice_credit').some(item => /quantity/i.test(item.id)))
observe('UK-AF-02', { credit, residual: 'UK-02 has no structured credited quantity; original quantity remains original' })

session = fill(session, 'invoice_credit', { input_1023: '316.05', input_1024: 'Too much original net',
  'credit-tax-reviewed': 'true', 'credit-net': '301.00', 'credit-tax': '15.05' })
result = click(session, 'invoice_credit', 'button_1026')
assert.equal(result.destination, 'invoice_credit')
assert.equal(result.session.records.business.error, 'creditDocument')
assert.equal(invoiceCredits(result.session, invoiceId).length, 1)
session = fill(result.session, 'invoice_credit', { input_1023: '10.00', input_1024: 'Agreed total only',
  'credit-tax-reviewed': 'false' })
session = click(session, 'invoice_credit', 'button_1026').session
session = click(session, 'invoice_credit_review', 'button_1774').session
const pending = invoiceCredits(session, invoiceId)[1]
assert.equal(pending.taxReview, 'pending')
assert.equal(pending.lines, undefined)
assert.ok(nodes(session, 'invoice_history').some(item => item.props?.textKey === 'creditDocuments.pendingHelp'))
assert.deepEqual(invoiceCredits(session, invoiceId)[0], credit)
observe('UK-AF-03', { overAllocationRefused: true, pendingCredit: pending.reference, pendingTaxReview: pending.taxReview })

let preferences = fill(initial(), 'reporting_preferences', { select_1443: 'April', 'finance-year-start-day': '6' })
preferences = click(preferences, 'reporting_preferences', 'button_1445').session
const scope = { from: '2026-04-06', to: '2027-04-05', currency: 'GBP', timezone: 'Europe/London',
  yearStart: preferences.records.settings.preferences.yearStart,
  yearStartDay: preferences.records.settings.preferences.yearStartDay }
assert.deepEqual(selectFinanceReportSnapshot(preferences, scope).financialYear, { from: scope.from, to: scope.to })
assert.equal(selectFinanceReportSnapshot(preferences, { ...scope, to: '2027-04-06' }).financialYear, null)
const ledger = initial(), statement = selectedStatement(ledger, 'main')
assert.equal(statementOpeningMinor(ledger, statement), 1287907)
assert.ok(!statementCandidates(ledger, statement).some(item => item.id === 'harbour-income'))
// Explicit selector fixture: October's bus item was not cleared. This is not browser acceptance.
const october = ledger.records.ledger.statements['statement-october']
october.snapshot = october.snapshot.filter(item => item.id !== 'travel-bus')
october.selected = october.selected.filter(id => id !== 'travel-bus')
october.closing = '12894.07'
assert.ok(statementCandidates(ledger, statement).some(item => item.id === 'travel-bus'))
assert.equal(statementOpeningMinor(ledger, statement), 1289407)
observe('UK-AF-04', { year: selectFinanceReportSnapshot(preferences, scope).financialYear,
  statementOpeningMinor: statementOpeningMinor(ledger, statement), olderUnmatchedCarried: true })

// Use the projected ordinary export control and serialize the retained Blob, not a hand-built export fixture.
const exportDoor = nodes(session, 'reports').find(item => item.interaction?.some(action => action.targetRoute === 'agent_export'))
assert.ok(exportDoor)
session = click(session, 'reports', exportDoor.id).session
session = fill(session, 'agent_export', { select_1671: 'Accountant handoff', input_1672: 'XLSX' })
assert.equal(click(session, 'agent_export', 'button_1675').destination, 'agent_export')
assert.equal(Object.keys(session.records.agents.exports).length, 0)
result = click(session, 'agent_export', 'button_1676')
assert.equal(result.destination, 'reports')
assert.equal(result.session.records.agents.exportDraft, undefined)
session = click(result.session, 'reports', exportDoor.id).session
session = fill(session, 'agent_export', { select_1671: 'Accountant handoff', input_1672: 'JSON' })
session = click(session, 'agent_export', 'button_1675').session
const file = selectedFinanceExport(session), bytes = await file.blob.text(), data = JSON.parse(bytes)
assert.deepEqual(data.credits.find(item => item.id === credit.id), JSON.parse(JSON.stringify(credit)))
assert.equal(data.credits.find(item => item.id === pending.id).taxReview, 'pending')
assert.ok(data.allocations.some(item => data.movements.some(row => row.id === item.movementId)))
assert.ok(data.statements.some(item => item.id === 'statement-october'))
assert.ok(data.receipts.every(item => item.sourceBytes === 'not-included' && item.sources.every(source => !('blob' in source))))
const csv = financeExportText({ ...file, format: 'CSV' })
assert.ok(csv.includes('"recordType","id","reference","details"'))
const parseCsv = text => {
  const rows = []; let row = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"' && quoted && text[i + 1] === '"') { cell += '"'; i++ }
    else if (c === '"') quoted = !quoted
    else if (!quoted && c === ',') { row.push(cell); cell = '' }
    else if (!quoted && c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  assert.equal(quoted, false)
  return rows
}
const csvRows = parseCsv(csv.replace(/^\uFEFF/, ''))
assert.deepEqual(JSON.parse(csvRows.find(row => row[0] === 'credits' && row[1] === credit.id)[3]),
  data.credits.find(item => item.id === credit.id))
session.records.business.invoices[invoiceId].notes = 'Later edit'
assert.equal(financeExportText(file), bytes)
observe('UK-AF-05', { jsonBytes: file.blob.size, csvBytes: Buffer.byteLength(csv),
  invoices: data.invoices.length, credits: data.credits.length, allocations: data.allocations.length,
  statements: data.statements.length, originalBytesExplicitlyExcluded: true, snapshotStable: true })
