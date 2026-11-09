// Dependency-free source reproduction. No browser, server, package install or mutable product imports.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'

const revision = '01e9a757f839c0704876459045950e82ffa0ef3d'
const expectedTree = '03697eae645d44dbaf7554191985093060927432'
assert.equal(execFileSync('git', ['rev-parse', `${revision}^{tree}`], { encoding: 'utf8' }).trim(), expectedTree)
const root = 'admin/src/components/features/finance/'
const read = name => execFileSync('git', ['show', `${revision}:${name}`], {
  encoding: 'utf8', maxBuffer: 40 * 1024 * 1024,
})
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
  const module = moduleFor(`${root}${name}.ts`)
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
const projection = await load('finance-record-presentation')
const business = await load('business-record')
const receipt = await load('receipt-editor')
const lines = await load('receipt-lines')
const search = await load('finance-search')
const types = await load('mock-types')
const exports = await load('agent-export-model')
const desktop = JSON.parse(read(`${root}data/desktop.json`))
const manifest = JSON.parse(read(`${root}data/manifest.json`))
const initial = () => ({ state: { ...manifest.defaults }, records: records.initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const nodes = (items, session) => (items ?? []).flatMap(node => node.pane
  || !types.visibleNode(node, session.state) ? [] : [node, ...nodes(node.children, session)])
const projected = (screen, session) => projection.projectFinanceRecords(desktop[screen], screen, session, desktop)
const act = (session, screen, id) => {
  const view = projected(screen, session)
  const node = nodes([...view.content, ...view.context], session).find(node => node.id === id)
  assert(node, `Missing current control ${screen}/${id}`)
  return transitions.applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
// Match the live runtime.field dispatch for ordinary text/select changes.
const field = (session, screen, id, value) => receipt.editReceiptField(session, screen, id, value)
  ?? lines.editReceiptLineField(session, screen, id, value)
  ?? business.setBusinessField(session, screen, id, value)
  ?? search.setFinanceSearch(session, screen, id, value)
const fields = (session, screen, values) => Object.entries(values)
  .reduce((current, [id, value]) => field(current, screen, id, value), session)
const controls = (screen, session) => nodes(projected(screen, session).content, session)
  .filter(node => node.interaction?.length || ['input', 'select', 'checkbox'].includes(node.component))
  .map(node => ({ id: node.id, props: node.props, interaction: node.interaction }))

const handoff = await load('accountant-handoff')
const tax = await load('tax-document')
const report = await load('report-model')
const model = await load('business-model')
const agents = await load('agent-model')
const originals = await load('receipt-source')
const rate = await load('rate-record')
const statement = await load('ledger-statement-chain')
const scope = { from: '2026-11-01', to: '2026-11-30', currency: 'CZK',
  yearStart: 'January', yearStartDay: 1, timezone: 'Europe/Prague' }
const observations = []
const observe = (id, meaning, details) => observations.push({ id, meaning, details })
const json = value => JSON.parse(JSON.stringify(value))

// Current accepted addition: explicit treatment, full-document review, validation and retained preview.
let session = act(initial(), 'invoices', 'button_6764').session
const invoiceId = session.records.business.selectedInvoiceId
session = fields(session, 'invoice_new', { input_930: 'CZ-REVIEW-01', select_934: 'EUR', input_937: '100.00',
  select_939: '21% VAT', 'tax-document-regime': 'standard', 'tax-document-jurisdiction': 'CZ',
  'tax-document-sellerName': 'Reviewed Seller s.r.o.', 'tax-document-sellerAddress': 'Praha',
  'tax-document-sellerTaxId': 'CZ12345678', 'tax-document-buyerName': 'Reviewed Buyer s.r.o.',
  'tax-document-buyerAddress': 'Brno', 'tax-document-buyerTaxId': 'CZ87654321',
  'tax-document-supplyDate': '2026-11-02', 'tax-document-taxPoint': '2026-11-03',
  'tax-document-receivedDate': '2026-11-05', 'tax-document-taxPeriod': '2026-11' })
let result = act(session, 'invoice_new', 'button_942')
assert.equal(result.destination, 'invoice_new')
assert.equal(result.session.records.business.error, 'taxDocument')
session = fields(result.session, 'invoice_new', { 'tax-document-domesticTaxReviewed': 'true',
  'tax-document-domesticCurrency': 'CZK', 'tax-document-domesticTax': '514.51',
  'tax-document-conversionDate': '2026-11-03', 'tax-document-conversionRate': '24.5',
  'tax-document-conversionSource': 'Fictional reviewed dated rate' })
result = act(session, 'invoice_new', 'button_942')
assert.equal(result.destination, 'invoice_new')
assert.ok(tax.taxDocumentIssues(model.selectInvoiceEditor(result.session).draft.document,
  { issueDate: '2026-11-04', currency: 'EUR', tax: '21.00' })['tax-document-conversionReason'])
session = field(result.session, 'invoice_new', 'tax-document-conversionReason', 'Reviewed one-cent source rounding')
result = act(session, 'invoice_new', 'button_943')
const preview = json(model.selectInvoiceEditor(result.session).preview)
session = field(result.session, 'invoice_new', 'tax-document-buyerName', 'Later unsaved buyer')
assert.deepEqual(json(model.selectInvoiceEditor(session).preview), preview)
session = act(session, 'invoice_new', 'finance-discard-invoice').session
assert.equal(session.records.business.invoices[invoiceId].document, undefined)
// Reapply the preview's reviewed values through the real field dispatcher.
for (const [id, key] of Object.entries(tax.taxDocumentFields)) {
  session = field(session, 'invoice_new', id, preview.document[key])
}
session = fields(session, 'invoice_new', { input_930: preview.reference, select_934: preview.currency,
  input_937: '100.00', select_939: '21% VAT' })
session = act(session, 'invoice_new', 'button_942').session
result = act(session, 'invoice_issue', 'button_969')
session = result.session
const issued = json(session.records.business.invoices[invoiceId])
assert.equal(issued.status, 'issued')
assert.equal(issued.document.domesticTax, '514.51')
assert.equal(issued.document.buyerName, 'Reviewed Buyer s.r.o.')
assert.deepEqual(json(model.invoiceTotals(issued)), { net: 16000, tax: 2100, total: 18100 })
observe('accepted-invoice-review', 'Source command/record assertions passed; no browser acceptance', {
  invoiceId, totals: model.invoiceTotals(issued), document: issued.document,
  rejectedMissingDomesticEvidence: true, rejectedUnexplainedOverride: true, isolatedPreviewAndDiscard: true,
})

// A reviewed credit has its own document evidence and signed original-line reductions.
const cashBefore = JSON.stringify(session.records.movements)
session = fields(session, 'invoice_credit', { input_1023: '12.10', input_1024: 'Fictional price correction',
  'credit-tax-reviewed': 'true', 'credit-net': '10.00', 'credit-tax': '2.10',
  'credit-reference': 'CZ-CREDIT-01', 'credit-date': '2026-11-08', 'tax-document-regime': 'standard',
  'tax-document-jurisdiction': 'CZ', 'tax-document-supplyDate': '2026-11-08',
  'tax-document-taxPoint': '2026-11-08', 'tax-document-domesticTaxReviewed': 'true',
  'tax-document-domesticCurrency': 'CZK', 'tax-document-domesticTax': '51.45',
  'tax-document-conversionDate': '2026-11-08', 'tax-document-conversionRate': '24.5',
  'tax-document-conversionSource': 'Fictional credit-specific reviewed rate' })
result = act(session, 'invoice_credit', 'button_1026')
assert.equal(result.destination, 'invoice_credit_review')
session = act(result.session, 'invoice_credit_review', 'button_1774').session
const credit = Object.values(session.records.business.credits)[0]
assert.equal(credit.totalMinor, -1210)
assert.equal(credit.document.domesticTax, '51.45')
assert.deepEqual(json(credit.lines), [{ originalLineId: 'design', netMinor: -1000, taxMinor: -210 },
  { originalLineId: 'handbook', netMinor: 0, taxMinor: 0 }])
assert.deepEqual(json(credit.original), issued)
assert.equal(JSON.stringify(session.records.movements), cashBefore)
session = fields(session, 'invoice_credit', { input_1023: '91.00', input_1024: 'Exhaustion check',
  'credit-tax-reviewed': 'true', 'credit-net': '91.00', 'credit-tax': '0.00' })
result = act(session, 'invoice_credit', 'button_1026')
assert.equal(result.destination, 'invoice_credit')
assert.equal(result.session.records.business.error, 'creditDocument')
session = act(result.session, 'invoice_credit', 'button_7027').session
assert.equal(Object.keys(session.records.business.credits).length, 1)
assert.equal(session.records.business.creditDraft, undefined)
observe('accepted-credit-review', 'Signed line identities, separate evidence, line cap and cancellation preserved', {
  creditId: credit.id, totalMinor: credit.totalMinor, lines: credit.lines, domesticTax: credit.document.domesticTax,
})

// Manual purchase-credit relation, signed export meaning, exact original bytes and Cancel.
session = act(session, 'receipts', 'receipt-add-manual').session
session = fields(session, 'receipt_manual', { select_306: 'Credit note', input_307: 'OfficeLab',
  input_308: 'PURCHASE-CREDIT-01', select_310: 'CZK — Czech koruna', input_312: '100.00',
  input_313: '21.00', input_314: '121.00', 'tax-document-regime': 'other', 'tax-document-jurisdiction': 'CZ',
  'tax-document-originalReceiptId': 'office' })
session = act(session, 'receipt_manual', 'button_320').session
const receiptId = session.records.receipts.selectedId
const purchase = json(session.records.receipts.byId[receiptId])
assert.equal(purchase.document.originalDocument.id, 'office')
assert.equal(purchase.document.originalDocument.total, '120.00')
session = field(session, 'receipt_edit_ready', 'tax-document-sellerName', 'Discard this review')
session = act(session, 'receipt_edit_ready', 'button_388').session
assert.deepEqual(json(session.records.receipts.byId[receiptId]), purchase)
const source = originals.selectReceiptOriginal(session, { receiptId: 'office', sourceId: 'office-original' }, desktop)
assert.ok(source.blob && source.blob.size > 0)
assert.equal(originals.selectReceiptOriginal(session, { receiptId: 'office', sourceId: 'missing' }, desktop).blob,
  undefined)
observe('accepted-purchase-credit', 'Original facts retained, Cancel discarded review draft, exact source ID enforced', {
  receiptId, originalDocument: purchase.document.originalDocument, authoredOriginalBytes: source.blob.size,
})

// Generate actual serialized Blobs through the existing projected Create file control.
session = agents.withAgent(session, { exportDraft: { ...agents.defaultExportDraft(), scope: 'Accountant handoff',
  format: 'XLSX', origin: 'agent_report_request', report: report.selectFinanceReportSnapshot(session, scope) } })
result = act(session, 'agent_export', 'button_1675')
assert.equal(result.destination, 'agent_export')
assert.equal(result.session.records.agents.error.key, 'unsupportedFormat')
session = field(result.session, 'agent_export', 'input_1672', 'JSON')
const canceled = act(session, 'agent_export', 'button_1676').session
assert.equal(canceled.records.agents.exportDraft, undefined)
assert.equal(Object.keys(canceled.records.agents.exports).length, 0)
result = act(session, 'agent_export', 'button_1675')
session = result.session
const file = exports.selectedFinanceExport(session)
const bytes = await file.blob.text(), snapshot = JSON.parse(bytes)
assert.equal(snapshot.kind, 'accountant')
assert.equal(snapshot.credits[0].original.reference, 'CZ-REVIEW-01')
assert.equal(snapshot.receipts.find(row => row.id === receiptId).documentSign, -1)
assert.equal(snapshot.receipts.find(row => row.id === receiptId).sourceBytes, 'not-included')
assert.ok(snapshot.statements.some(row => row.id === 'statement-october'))
assert.equal(snapshot.report.basis, 'transaction-date-cash')
const csvText = exports.financeExportText({ ...file, format: 'CSV' })
assert.ok(csvText.includes('originalLineId') && csvText.includes('domesticTax') && csvText.includes('movementId'))
session = field(session, 'invoice_new', 'tax-document-sellerName', 'Later edit')
assert.equal(await file.blob.text(), bytes)
observe('accepted-export-bytes', 'JSON Blob and CSV serialization preserve supported joins and tax evidence', {
  jsonBytes: file.blob.size, csvCharacters: csvText.length, originalBytesExcluded: true,
  rejectedXlsx: true, cancelCreatedNoFile: true, immutableSnapshot: true,
})

// CZ-AF-01: the two reachable authored supplier obligations are absent from this joined handoff.
let supplierSession = act(initial(), 'suppliers', 'business-supplier-office').session
supplierSession = act(supplierSession, 'supplier', 'business-office-credit').session
supplierSession = act(supplierSession, 'credit_note', 'button_523').session
supplierSession = act(supplierSession, 'refund', 'button_704').session
assert.ok(supplierSession.records.business.allocations['office-refund-link'].linked)
const supplierData = handoff.captureAccountantHandoff(supplierSession, scope)
const documentIds = new Set([...supplierData.receipts, ...supplierData.invoices, ...supplierData.credits].map(row => row.id))
const dangling = supplierData.allocations.filter(row => !documentIds.has(row.recordId))
assert.deepEqual(dangling.map(row => row.recordId).sort(), ['cn1082', 'sp224'])
assert.ok(dangling.every(row => !supplierData.exclusions.some(item => item.id === row.recordId)))
assert.ok(!supplierData.suppliers.some(row => row.id === 'power'))
const supplierJson = exports.financeExportText({ snapshot: supplierData, format: 'JSON', columns: 'All columns' })
const supplierCsv = exports.financeExportText({ snapshot: supplierData, format: 'CSV', columns: 'All columns' })
assert.ok(supplierJson.includes('cn1082') && supplierCsv.includes('sp224-original'))
observe('CZ-AF-01', 'Confirmed defect: joined export contains unresolved supplier obligation IDs without exclusions', {
  dangling: json(dangling), supplierIds: supplierData.suppliers.map(row => row.id), exclusions: supplierData.exclusions,
})

// CZ-AF-02: reference admission is asymmetric between invoices and credit documents.
let clash = fields(initial(), 'invoice_credit', { input_1023: '120.00', input_1024: 'Return' })
clash = act(clash, 'invoice_credit', 'button_1026').session
clash = act(clash, 'invoice_credit_review', 'button_1774').session
assert.equal(Object.values(clash.records.business.credits)[0].reference, 'CN-001')
clash = act(clash, 'invoices', 'button_6764').session
clash = fields(clash, 'invoice_new', { input_930: 'CN-001' })
clash = act(clash, 'invoice_new', 'button_942').session
clash = act(clash, 'invoice_issue', 'button_969').session
const collisionInvoice = clash.records.business.invoices[clash.records.business.selectedInvoiceId]
assert.equal(collisionInvoice.status, 'issued')
assert.equal(collisionInvoice.reference, Object.values(clash.records.business.credits)[0].reference)
observe('CZ-AF-02', 'Confirmed defect: an invoice can reuse an existing credit reference', {
  invoiceId: collisionInvoice.id, creditId: Object.values(clash.records.business.credits)[0].id,
  duplicateReference: collisionInvoice.reference, invoiceStatus: collisionInvoice.status,
})

// CZ-AF-03: newly authored rate label bypasses localization, unlike its translated Help.
let rateSession = fields(initial(), 'exchange_rate_edit', { select_1464: 'GBP', select_1465: 'CZK',
  input_1467: '2026-11-02', input_1468: '29.00', input_1469: 'Fictional dated rate' })
const rateNode = controls('exchange_rate_edit', rateSession).find(node => node.id === 'input_1468')
assert.equal(rateNode.props.label, 'Rate: 1 GBP in CZK')
assert.equal(rateNode.props.labelKey, undefined)
assert.equal(rateNode.props.helpKey, 'configuration.rateHelp')
rateSession = act(rateSession, 'exchange_rate_edit', 'button_1471').session
assert.equal(rate.selectFinanceRate(rateSession, 'GBP', 'CZK', '2026-11-02').rate, '29.00')
assert.equal(rate.selectFinanceRate(rateSession, 'GBP', 'CZK', '2026-11-03'), undefined)
observe('CZ-AF-03', 'Confirmed localization defect; exact pair/date rate save itself works', rateNode.props)

// Narrow source check of the historical statement-opening repair.
const base = initial(), november = base.records.ledger.statements['statement-november']
assert.equal(statement.statementOpeningMinor(base, november), 1287907)
observe('accepted-period-boundary', 'Retained prior close anchors November; broader browser replay unclaimed', {
  openingMinor: statement.statementOpeningMinor(base, november), reportBasis: snapshot.report.basis,
  taxPeriodRemainsDocumentMetadata: issued.document.taxPeriod,
})
console.log(JSON.stringify({ revision, observations, limits: 'Source characterization only; defects are asserted, not accepted.' },
  null, 2))
