import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'
import { posix } from 'node:path'
import vm from 'node:vm'

// Read only immutable Git objects from this assigned checkout. No dependencies or servers.
const revision = '01e9a757f839c0704876459045950e82ffa0ef3d'
const repo = process.cwd()
const prefix = 'admin/src/components/features/finance/'
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 30_000_000 }).trim()
assert.equal(git('branch', '--show-current'), 't3/finance-receipts-evidence-review')
assert.equal(git('merge-base', 'HEAD', revision), revision)
const loaded = new Map(), hashes = {}
const read = path => {
  const source = execFileSync('git', ['-C', repo, 'show', `${revision}:${path}`],
    { encoding: 'utf8', maxBuffer: 30_000_000 })
  hashes[path] = createHash('sha256').update(source).digest('hex')
  return source
}
const load = path => {
  if (loaded.has(path)) return loaded.get(path)
  let module
  if (path === 'react') module = new vm.SyntheticModule(['useSyncExternalStore'], function () {
    this.setExport('useSyncExternalStore', (_subscribe, get) => get())
  }, { identifier: path })
  else if (path.endsWith('.json')) module = new vm.SyntheticModule(['default'], function () {
    this.setExport('default', JSON.parse(read(path)))
  }, { identifier: path })
  else module = new vm.SourceTextModule(stripTypeScriptTypes(read(path)), { identifier: path })
  loaded.set(path, module)
  return module
}
const link = (specifier, parent) => specifier === 'react' ? load('react')
  : load(posix.normalize(posix.join(posix.dirname(parent.identifier),
    /\.(ts|json)$/.test(specifier) ? specifier : `${specifier}.ts`)))
const extra = async file => {
  const module = load(`${prefix}${file}.ts`)
  if (module.status === 'unlinked') await module.link(link)
  if (module.status === 'linked') await module.evaluate()
  return module.namespace
}
const { applyFinanceCommand } = await extra('finance-transition')
const { initialFinanceRecords } = await extra('finance-records')
const { projectFinanceRecords } = await extra('finance-record-presentation')
const { presentFinanceList, setFinanceSearch } = await extra('finance-search')
const { receiptLineTotals, getReceipt, validateReceipt } = await extra('receipt-model')
const { editReceiptField } = await extra('receipt-editor')
const { editReceiptLineField } = await extra('receipt-lines')
const { editIntakeField } = await extra('intake-rules')
const { setBusinessField } = await extra('business-record')
const { financeMovement, financeMovements } = await extra('ledger-model')
const { beginFileSelection, finishFileSelection, inspectReceiptFile } = await extra('receipt-files')
const { selectedFinanceExport } = await extra('agent-export-model')
const { supplierDocuments } = await extra('supplier-joins')
const screens = JSON.parse(read(`${prefix}data/desktop.json`))
const defaults = JSON.parse(read(`${prefix}data/manifest.json`)).defaults
const initial = () => ({ records: initialFinanceRecords(), state: { ...defaults }, fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'overview' })
const nodes = values => (values ?? []).flatMap(node => [node, ...nodes(node.children)])
const project = (session, screen) => projectFinanceRecords(screens[screen], screen, session, screens)
const controls = (session, screen) => nodes([...project(session, screen).context, ...project(session, screen).content])
const act = (session, screen, id) => {
  const control = controls(session, screen).find(node => node.id === id)
  assert.ok(control, `Missing projected ordinary control ${screen}:${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: control.interaction ?? [] })
}
const field = (session, screen, id, value) => {
  assert.ok(controls(session, screen).some(node => node.id === id), `Missing field ${screen}:${id}`)
  return editIntakeField(session, screen, id, value) ?? editReceiptField(session, screen, id, value)
    ?? editReceiptLineField(session, screen, id, value) ?? setBusinessField(session, screen, id, value)
    ?? setFinanceSearch(session, screen, id, value)
}
const receiptRows = screen => nodes(screen.content).filter(node => node.id.startsWith('receipt-open:')
  && node.component === 'section').map(node => node.id.slice('receipt-open:'.length))
const list = session => presentFinanceList(project(session, 'receipts'), 'receipts', session, screens,
  { empty: 'No matches', clear: 'Clear', count: String }, 0, 100)
const results = []
const observe = (id, kind, expected, observed) => results.push({ id, kind, expected, observed })
const manual = (session, reference, type = 'Receipt', supplier = 'Month End Stationery') => {
  session = act(session, 'receipts', 'receipt-add-manual').session
  for (const [id, value] of Object.entries({ input_307: supplier, input_308: reference,
    input_309: '2026-11-02', input_312: '10.00', input_313: '2.00', input_314: '12.00', select_306: type })) {
    session = field(session, 'receipt_manual', id, value)
  }
  const saved = act(session, 'receipt_manual', 'button_320')
  assert.equal(saved.destination, 'receipt_saved')
  return saved.session
}

const { agentFieldChange } = await extra('agent-model')
const { captureAccountantHandoff } = await extra('accountant-handoff')
const { selectReceiptOriginal } = await extra('receipt-source')
const { selectFinanceReportScope } = await extra('settings-model')
const { exportReceipt } = await extra('receipt-export')
const { financeExportText } = await extra('agent-export-model')
const exportFile = (session, scope, format = 'JSON') => {
  for (const [id, value] of Object.entries({ select_1671: scope, input_1672: format })) {
    assert.ok(controls(session, 'agent_export').some(node => node.id === id))
    session = agentFieldChange(session, 'agent_export', id, value)
  }
  const result = act(session, 'agent_export', 'button_1675')
  assert.equal(result.destination, 'agent_export_done')
  return selectedFinanceExport(result.session)
}
const csvRows = text => {
  const rows = []; let row = [], cell = '', quoted = false
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++ } else quoted = !quoted
    } else if (!quoted && c === ',') { row.push(cell); cell = '' }
    else if (!quoted && c === '\r' && text[i + 1] === '\n') {
      row.push(cell); rows.push(row); row = []; cell = ''; i++
    } else cell += c
  }
  return rows
}

let session = manual(manual(initial(), 'ME-001'), 'ME-002')
assert.ok(receiptRows(list(session).screen).includes('manual-2'))
session = field(session, 'receipts', 'input_2', 'ME-002')
assert.deepEqual(receiptRows(list(session).screen), ['manual-2'])
observe('PF01-001', 'repaired source/probe', 'Both same-supplier receipts retain list/search identity',
  { searched: receiptRows(list(session).screen) })
assert.equal(receiptLineTotals({ id: 'fraction', quantity: '0.145', price: '1.00', tax: 'Zero rated' }, 'GBP').net, 15)
observe('PF01-002', 'repaired source/probe', '0.145 x GBP 1 rounds once to 15p', { netMinor: 15 })

session = manual(initial(), 'CREDIT-PROBE', 'Credit note')
session = setFinanceSearch(session, 'receipt_bulk', 'collection-select:receipts:manual-1', 'true')
const csvFile = exportFile(session, 'Only my selected receipts', 'CSV')
const csvText = await csvFile.blob.text(), parsed = csvRows(csvText)
const csvRecord = Object.fromEntries(parsed[0].map((key, i) => [key, parsed[1][i]]))
assert.equal(csvRecord.type, 'Credit note'); assert.equal(csvRecord.documentSign, '-1')
assert.equal(csvRecord.total, '12.00')
assert.equal(JSON.parse(csvRecord.details).sourceBytes, 'not-included')
const jsonFile = exportFile(session, 'Only my selected receipts')
const jsonRow = JSON.parse(await jsonFile.blob.text()).rows[0]
assert.equal(jsonRow.documentSign, -1); assert.equal(jsonRow.values.type, 'Credit note')
observe('PF01-003-bytes', 'repaired source/probe', 'CSV/JSON retain positive magnitudes plus explicit credit sign',
  { type: csvRecord.type, sign: csvRecord.documentSign, total: csvRecord.total,
    columns: parsed[0], jsonSign: jsonRow.documentSign })
const previewSession = { ...session, records: { ...session.records, agents: { ...session.records.agents,
  exports: { [csvFile.id]: csvFile }, conversations: { ...session.records.agents.conversations,
    CFO: { ...session.records.agents.conversations.CFO, exportId: csvFile.id } } } } }
const previewTable = controls(previewSession, 'agent_file').find(node => node.id === 'table_2399')
assert.ok(previewTable)
assert.equal(JSON.stringify(previewTable).includes('Credit note'), false)
assert.equal(JSON.stringify(previewTable).includes('documentSign'), false)
observe('FA01-003-preview', 'residual PF01-003 presentation subset', 'File readback distinguishes purchases and credits',
  { table: previewTable, bytesHaveSign: true })

const bytes = '%PDF-1.4\nFinal evidence probe original\n%%EOF'
session = act(initial(), 'receipt_source', 'receipt-original-replace').session
session = beginFileSelection(session, 'upload', 1)
const token = fileDraftToken(session)
function fileDraftToken(s) { return Object.values(s.records.receipts.intake.fileDrafts).at(-1).selection }
const choice = await inspectReceiptFile(new File([bytes], 'replacement.pdf', { type: 'application/pdf', lastModified: 1 }),
  `picked-${token}`)
assert.equal(choice.error, undefined)
session = finishFileSelection(session, 'upload', [choice], token)
session = act(session, 'upload', 'receipt-files-save').session
session = act(session, 'receipt_processing', 'receipt-processing-check').session
session = field(session, 'duplicate_compare', 'select_2386', 'Email copy')
session = act(session, 'duplicate_compare', 'button_477').session
session = act(session, 'duplicate_confirm', 'button_481').session
const alternate = getReceipt(session, 'office'), sourceId = alternate.sourceId
assert.equal(alternate.status, 'Duplicate')
assert.ok(controls(session, 'receipt_duplicate').some(node => node.id === `receipt-original-open:office:${sourceId}`))
assert.ok(controls(session, 'duplicate_compare').some(node => node.id === `receipt-original-download:office:${sourceId}`))
const original = selectReceiptOriginal(session, { receiptId: 'office', sourceId }, screens)
assert.equal(await original.blob.text(), bytes)
const structuredReceipt = exportReceipt(alternate)
assert.equal(structuredReceipt.sourceBytes, 'not-included')
assert.equal(structuredReceipt.sources.length, 2)
assert.ok(structuredReceipt.sources.every(source => !Object.hasOwn(source, 'blob')))
assert.equal(structuredReceipt.filename, 'replacement.pdf')
assert.deepEqual(supplierDocuments(session, 'office').map(row => row.id), ['office-email'])
observe('PF01-004', 'repaired source/probe', 'Retained alternate exact original has ordinary detail/comparison doorways',
  { sourceId, sha256: createHash('sha256').update(Buffer.from(await original.blob.arrayBuffer())).digest('hex') })

// Source limits: no substitution of primary bytes, empty/oversize/header refusal, invalid Cancel fence.
assert.equal(selectReceiptOriginal(session, { receiptId: 'office', sourceId, page: 1 }, screens).blob, undefined)
assert.equal(selectReceiptOriginal(session, { receiptId: 'office', sourceId: 'missing' }, screens).blob, undefined)
assert.equal((await inspectReceiptFile(new File([], 'empty.pdf', { type: 'application/pdf' }), 'empty')).error, 'empty')
assert.equal((await inspectReceiptFile(new File(['bad'], 'bad.pdf', { type: 'application/pdf' }), 'bad')).error, 'unsupported')
assert.equal((await inspectReceiptFile(new File([new Uint8Array(25 * 1024 * 1024 + 1)], 'large.pdf',
  { type: 'application/pdf' }), 'large')).error, 'oversized')
let cancel = act(initial(), 'receipt_source', 'receipt-original-replace').session
cancel = beginFileSelection(cancel, 'upload', 1)
const cancelToken = fileDraftToken(cancel)
cancel = finishFileSelection(cancel, 'upload', [{ ...choice, error: 'unsupported' }], cancelToken)
cancel = act(cancel, 'upload', 'receipt-files-save').session
cancel = act(cancel, 'upload_invalid', 'receipt-files-cancel').session
assert.equal(Object.keys(cancel.records.receipts.intake.fileDrafts).length, 0)
assert.equal(finishFileSelection(cancel, 'upload', [choice], cancelToken), cancel)
observe('source-limits', 'supported source/probe', 'Missing source/page gives no substitute; Cancel fences late picker',
  { oversizedLimitBytes: 25 * 1024 * 1024, cancelClearsDraft: true, noSourceSubstitution: true })

session = initial()
const file = exportFile(session, 'Accountant handoff')
const handoff = JSON.parse(await file.blob.text())
const orphan = handoff.allocations.filter(row => !handoff.invoices.some(doc => doc.id === row.recordId)
  && !handoff.receipts.some(doc => doc.id === row.recordId) && !handoff.credits.some(doc => doc.id === row.recordId))
assert.ok(orphan.some(row => row.recordId === 'sp224'))
assert.equal(handoff.suppliers.some(row => row.id === 'power'), false)
const refundSession = act(initial(), 'refund', 'button_704').session
const refundHandoff = JSON.parse(await exportFile(refundSession, 'Accountant handoff').blob.text())
const refundOrphan = refundHandoff.allocations.find(row => row.recordId === 'cn1082')
assert.ok(refundOrphan)
assert.equal(refundHandoff.receipts.some(row => row.id === 'cn1082'), false)
assert.equal(refundHandoff.credits.some(row => row.id === 'cn1082'), false)
observe('FA01-001-joined-payable', 'residual PF02-07/B02 handoff subset',
  'Every exported document allocation resolves to its document and supplier facts',
  { orphan, refundOrphan, supplierIds: handoff.suppliers.map(row => row.id),
    missing: 'SP-224 / Studio Power / GBP 240.00; CN-1082 / OfficeLab / GBP 12.00 credit' })
const csvHandoff = csvRows(financeExportText({ format: 'CSV', columns: 'All columns', snapshot: handoff }))
assert.equal(csvHandoff.length - 1, 2 + ['receipts', 'movements', 'invoices', 'credits', 'allocations', 'corrections',
  'statements', 'accounts', 'transfers', 'suppliers', 'exclusions'].reduce((sum, key) => sum + handoff[key].length, 0))
for (const row of csvHandoff.slice(1)) JSON.parse(row[3])
assert.equal(Object.isFrozen(file.snapshot.receipts[0].values), true)
const retainedText = await file.blob.text()
session = field(session, 'receipt_review', 'input_287', 'LATER-EDIT')
session = act(session, 'receipt_review', 'button_301').session
assert.equal(await file.blob.text(), retainedText)
assert.notEqual(getReceipt(session, 'office').values.reference, handoff.receipts.find(row => row.id === 'office').values.reference)
observe('frozen-joined-bytes', 'supported source/probe', 'CSV nested JSON and JSON keep the captured committed revision',
  { frozen: true, receiptRevision: handoff.receipts.find(row => row.id === 'office').revision,
    statementIds: handoff.statements.map(row => row.id), csvTypedRows: csvHandoff.length - 1 })

// Canonical association must be the only current evidence join after explicit unlink.
session = initial()
session = act(session, 'transaction_evidence', 'button_3393').session
assert.equal(getReceipt(session, 'office').movementId, undefined)
const unlinkSnapshot = captureAccountantHandoff(session, selectFinanceReportScope(session))
const reportReceiptIds = unlinkSnapshot.report.sources.find(row => row.movementId === 'office').receiptIds
assert.ok(reportReceiptIds.includes('office'))
assert.equal(unlinkSnapshot.movements.find(row => row.id === 'office').evidenceId, 'office')
observe('FA01-002-unlinked-evidence', 'residual PF02-07/C07 evidence join subset',
  'Explicit unlink retires the current cash-to-receipt relationship in report and handoff',
  { receiptMovementId: getReceipt(session, 'office').movementId ?? null, reportReceiptIds,
    movementEvidenceId: unlinkSnapshot.movements.find(row => row.id === 'office').evidenceId })

// Relationship closure is finite; alternate duplicate metadata is an explicit limitation.
session = initial()
session = act(session, 'duplicate_compare', 'button_477').session
session = act(session, 'duplicate_confirm', 'button_481').session
const duplicateSnapshot = captureAccountantHandoff(session, selectFinanceReportScope(session))
observe('duplicate-handoff-limit', 'scope limitation', 'Structured handoff declares excluded duplicate records',
  { receiptIds: duplicateSnapshot.receipts.map(row => row.id), exclusions: duplicateSnapshot.exclusions,
    duplicateDecisionExported: Object.hasOwn(duplicateSnapshot, 'duplicate') })

const localeKeys = ['agentTasks.accountantHandoff', 'agentTasks.handoffHelp', 'agentTasks.allColumns',
  'intakeFiles.originalMissing', 'intakeFiles.viewOriginal', 'intakeFiles.downloadOriginal']
for (const locale of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
  const data = JSON.parse(read(`admin/src/i18n/locales/${locale}/finance.json`))
  for (const key of localeKeys) assert.equal(typeof key.split('.').reduce((obj, part) => obj?.[part], data), 'string')
}
observe('seven-locale-source', 'bounded source check', 'Existing handoff and original controls have seven locale entries',
  { localeCount: 7, keys: localeKeys, fullTranslationLintRun: false })

const result = { sourceRevision: revision, sourceTree: git('rev-parse', `${revision}^{tree}`),
  worktree: repo, branch: git('branch', '--show-current'), node: process.version, host: process.env.COMPUTERNAME,
  method: 'pinned Git-object VM reducers/projections and Blob serializers; no React/browser acceptance',
  results, loadedSourceSha256: hashes }
console.log(JSON.stringify(result, null, 2))
