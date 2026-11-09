import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { posix, resolve } from 'node:path'
import vm from 'node:vm'

// Read only immutable Git objects from this assigned checkout. No dependencies or servers.
const revision = '9d63a5afad76c23fcf645a61e331caa6f3c193d0'
const repo = process.cwd()
const prefix = 'admin/src/components/features/finance/'
const output = resolve(repo, '.artifacts/post-fix/01-receipts-evidence')
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 30_000_000 }).trim()
assert.equal(git('branch', '--show-current'), 't3/post-fix-receipts-evidence-review')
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
const { financePresentation } = await extra('mock-presentation')
const { visibleNode } = await extra('mock-types')
const { receiptOriginal } = await extra('receipt-source')
const { beginFileSelection, finishFileSelection, inspectReceiptFile } = await extra('receipt-files')
const { selectedFinanceExport } = await extra('agent-export-model')
const { supplierDocuments } = await extra('supplier-joins')
const { receiptNavigationPath } = await extra('receipt-route')
const screens = JSON.parse(read(`${prefix}data/desktop.json`))
const defaults = JSON.parse(read(`${prefix}data/manifest.json`)).defaults
const initial = () => ({ records: initialFinanceRecords(), state: { ...defaults }, fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'overview' })
const nodes = values => (values ?? []).flatMap(node => [node, ...nodes(node.children)])
const project = (session, screen) => projectFinanceRecords(screens[screen], screen, session, screens)
const controls = (session, screen) => nodes([...project(session, screen).context, ...project(session, screen).content])
const visibleControls = (session, screen) => {
  const walk = values => values.flatMap(node => !visibleNode(node, session.state) ? [] : [node, ...walk(node.children ?? [])])
  return walk(financePresentation(project(session, screen)).content).filter(node => node.interaction?.length)
}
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

let session = manual(manual(initial(), 'ME-001'), 'ME-002')
assert.ok(getReceipt(session, 'manual-1') && getReceipt(session, 'manual-2'))
const rawIds = receiptRows(project(session, 'receipts'))
const ordinary = list(session)
assert.ok(rawIds.includes('manual-1') && rawIds.includes('manual-2'))
assert.ok(receiptRows(ordinary.screen).includes('manual-1'))
assert.ok(!receiptRows(ordinary.screen).includes('manual-2'))
session = field(session, 'receipts', 'input_2', 'ME-002')
const searched = list(session)
assert.equal(searched.pagination.total, 0)
observe('PF01-001-same-supplier-identity', 'confirmed defect', 'Both distinct receipts reopen and ME-002 is searchable',
  { committed: ['manual-1', 'manual-2'], beforePagination: rawIds, ordinary: receiptRows(ordinary.screen),
    searchedIds: receiptRows(searched.screen), searchedTotal: searched.pagination.total })

session = initial()
const cashBeforeCanonical = structuredClone(financeMovements(session))
session = field(session, 'duplicate_compare', 'select_2386', 'Email copy')
session = act(session, 'duplicate_compare', 'button_477').session
session = act(session, 'duplicate_confirm', 'button_481').session
assert.equal(getReceipt(session, 'office').status, 'Duplicate')
assert.equal(getReceipt(session, 'office-email').movementId, 'office')
assert.equal(getReceipt(session, 'office').movementId, undefined)
assert.deepEqual(supplierDocuments(session, 'office').map(row => row.id), ['office-email'])
assert.deepEqual(financeMovements(session), cashBeforeCanonical)
observe('support-canonical-email', 'supported path', 'Canonical choice moves only evidence association; one supplier document',
  { status: getReceipt(session, 'office').status, canonicalMovement: getReceipt(session, 'office-email').movementId,
    supplierIds: supplierDocuments(session, 'office').map(row => row.id), cashAmount: financeMovement(session, 'office')?.amount,
    duplicateControls: visibleControls(session, 'receipt_duplicate')
      .map(n => ({ id: n.id, label: n.props?.label, actions: n.interaction })) })

const picked = async (session, filename, content) => {
  session = beginFileSelection(session, 'upload', 1)
  const selection = session.records.receipts.intake.fileDrafts['upload:batch'].selection
  const choice = await inspectReceiptFile(new File([content], filename, { type: 'application/pdf', lastModified: 1 }),
    `picked-${selection}`)
  assert.equal(choice.error, undefined)
  session = finishFileSelection(session, 'upload', [choice], selection)
  return act(session, 'upload', 'receipt-files-save').session
}
const bytes = '%PDF-1.4\nReceipt probe original\n%%EOF'

let replacement = act(initial(), 'receipt_source', 'receipt-original-replace').session
replacement = beginFileSelection(replacement, 'upload', 1)
const replacementChoice = await inspectReceiptFile(new File([bytes], 'replacement.pdf', { type: 'application/pdf' }), 'replacement-1')
replacement = finishFileSelection(replacement, 'upload', [replacementChoice])
replacement = act(replacement, 'upload', 'receipt-files-save').session
replacement = act(replacement, 'receipt_processing', 'receipt-processing-check').session
replacement = field(replacement, 'duplicate_compare', 'select_2386', 'Email copy')
replacement = act(replacement, 'duplicate_compare', 'button_477').session
replacement = act(replacement, 'duplicate_confirm', 'button_481').session
replacement = act(replacement, 'receipts', 'receipt-open:office').session
assert.equal(getReceipt(replacement, 'office').status, 'Duplicate')
assert.equal(await receiptOriginal(replacement, 'receipt_source', screens).blob.text(), bytes)
const alternateControls = visibleControls(replacement, 'receipt_duplicate')
const compareControls = visibleControls(replacement, 'duplicate_compare')
const sourceAction = node => node.id.startsWith('receipt-original-')
  || node.interaction?.some(action => /source|download/.test(action.targetRoute ?? ''))
assert.ok(!alternateControls.some(sourceAction) && !compareControls.some(sourceAction))
const authoredImages = nodes(screens.duplicate_compare.content).filter(node => node.component === 'image')
const compareImages = nodes(project(replacement, 'duplicate_compare').content)
  .filter(node => node.component === 'image').map(node => ({ id: node.id,
    unchangedAuthoredImage: authoredImages.some(image => image.id === node.id && image.props?.src === node.props?.src),
    srcSha256: createHash('sha256').update(String(node.props?.src)).digest('hex') }))
assert.ok(compareImages.some(node => node.id === 'image_468'))
observe('PF01-004-alternate-source-doorway', 'confirmed defect',
  'Retained alternate original opens from the duplicate/comparison record after a canonical choice',
  { retainedFilename: getReceipt(replacement, 'office').sources.at(-1).filename,
    ordinaryDestination: 'receipt_duplicate', availableByDirectSourceRoute: true,
    sourceActionCount: [...alternateControls, ...compareControls].filter(sourceAction).length,
    compareImages, duplicateControls: alternateControls.map(node => ({ id: node.id, label: node.props?.label })) })

session = await picked(initial(), 'same.pdf', bytes)
session = await picked(session, 'same-again.pdf', bytes)
const ids = Object.keys(session.records.receipts.byId).filter(id => id.startsWith('upload-'))
assert.equal(ids.length, 2)
assert.ok(ids.every(id => getReceipt(session, id).status === 'Processing'))
const uploadedId = ids[0]
session = act(session, 'upload_progress', `receipt-open:${ids[1]}`).session
session = act(session, 'receipt_processing', 'receipt-processing-check').session
assert.equal(getReceipt(session, ids[1]).status, 'Needs review')
const uploaded = getReceipt(session, ids[1])
const original = receiptOriginal(session, 'receipt_source', screens)
assert.equal(await original.blob.text(), bytes)
assert.deepEqual(Buffer.from(await original.blob.arrayBuffer()), Buffer.from(bytes))
observe('support-picked-bytes-and-duplicate-limit', 'supported bytes; benchmark addition',
  'Picked bytes retain identity; arbitrary byte duplicate comparison is not implemented',
  { ids, selectedId: uploaded.id, filename: original.filename, exactBytes: true,
    originalSha256: createHash('sha256').update(Buffer.from(await original.blob.arrayBuffer())).digest('hex'),
    duplicateModel: session.records.receipts.duplicate, sourceIds: ids.map(id => getReceipt(session, id).sourceId) })

// Build a new upload correction through its ordinary fields, then inspect its committed export bytes.
for (const [id, value] of Object.entries({ input_286: 'Handoff Supplier', input_287: 'CN-PROBE',
  select_285: 'Credit note', input_291: '10.00', input_292: '2.00', input_293: '12.00',
  input_295: 'Month end', input_288: '2026-11-02' })) session = field(session, 'receipt_review', id, value)
session = act(session, 'receipt_review', 'button_302').session
assert.equal(getReceipt(session, uploaded.id).status, 'Ready')
session = setFinanceSearch(session, 'receipts', `collection-select:receipts:${uploaded.id}`, 'true')
session = act(session, 'receipt_bulk', 'button_546').session
session = act(session, 'agent_request', 'button_1617').session
session = field(session, 'agent_export', 'select_1671', 'Only my selected receipts')
const captured = act(session, 'agent_export', 'button_1675')
assert.equal(captured.destination, 'agent_export_done')
const csvFile = selectedFinanceExport(captured.session)
const csvText = await csvFile.blob.text()
assert.ok(csvText.includes('CN-PROBE'))
assert.equal(csvText.includes('Credit note'), false)
assert.equal(csvText.includes('same-again.pdf'), false)
assert.equal(csvFile.snapshot.rows[0].values.type, 'Credit note')
observe('PF01-003-export-handoff', 'confirmed shared export defect', 'All columns carries credit/debit type and a usable source manifest',
  { csv: csvText, filename: csvFile.filename, snapshotValues: csvFile.snapshot.rows[0].values,
    snapshotKeys: Object.keys(csvFile.snapshot.rows[0]), includesBlob: 'blob' in csvFile.snapshot.rows[0],
    receiptSourceFilename: uploaded.sources[0].filename })
const jsonSession = field(session, 'agent_export', 'input_1672', 'JSON')
const jsonFile = selectedFinanceExport(act(jsonSession, 'agent_export', 'button_1675').session)
const jsonText = await jsonFile.blob.text()
assert.equal(JSON.parse(jsonText).rows[0].values.type, 'Credit note')
observe('support-json-type', 'supported path', 'JSON retains committed type, tags and source filename',
  { row: JSON.parse(jsonText).rows[0], originalBytesIncluded: jsonText.includes('Receipt probe original') })

// Exact decimal reference for the implementation's own positive-half rounding policy.
session = initial()
session = act(session, 'receipt_lines', 'button_333').session
for (const [id, value] of Object.entries({ input_336: 'Measured item', input_337: '0.145',
  input_338: '1.00', select_340: 'Zero rated' })) session = field(session, 'receipt_line_new', id, value)
session = act(session, 'receipt_line_new', 'button_342').session
const savedLine = getReceipt(session, 'office').lines.find(line => line.description === 'Measured item')
assert.ok(savedLine)
const computed = receiptLineTotals(savedLine, 'GBP')
assert.equal(computed.net, 14)
assert.equal((145n * 100n + 500n) / 1000n, 15n)
session = field(session, 'receipt_review', 'input_291', '100.15')
session = field(session, 'receipt_review', 'input_293', '120.15')
const exactReady = act(session, 'receipt_review', 'button_302')
assert.equal(exactReady.destination, 'receipt_review')
assert.equal(exactReady.session.records.receipts.drafts.office.errors.total, 'lines')
let understated = field(exactReady.session, 'receipt_review', 'input_291', '100.14')
understated = field(understated, 'receipt_review', 'input_293', '120.14')
understated = act(understated, 'receipt_review', 'button_302').session
assert.equal(getReceipt(understated, 'office').status, 'Ready')
observe('PF01-002-line-rounding', 'confirmed defect', '0.145 × GBP 1.00 = 14.5p, rounded half-up to 15p',
  { savedLine, computed, expectedMinor: 15, exactHeaderRejected: exactReady.session.records.receipts.drafts.office.errors,
    understatedHeaderAccepted: getReceipt(understated, 'office').values.total })

session = initial()
const beforeSources = getReceipt(session, 'office').sources
session = act(session, 'receipt_source', 'receipt-original-replace').session
const noFile = act(session, 'upload', 'receipt-files-save')
assert.equal(noFile.destination, 'upload')
assert.equal(noFile.session.records.receipts.intake.fileErrors.upload, 'chooseFile')
session = beginFileSelection(noFile.session, 'upload', 1)
const token = session.records.receipts.intake.fileDrafts['upload:office'].selection
session = beginFileSelection(session, 'upload', 1)
const stale = finishFileSelection(session, 'upload', [replacementChoice], token)
assert.equal(stale, session)
const cancelled = act(session, 'upload', 'receipt-files-cancel')
assert.deepEqual(getReceipt(cancelled.session, 'office').sources, beforeSources)
assert.equal(cancelled.session.records.receipts.sourceTask, undefined)
const invalidFile = await inspectReceiptFile(new File(['not a PDF'], 'bad.pdf', { type: 'application/pdf' }), 'bad')
assert.equal(invalidFile.error, 'unsupported')
observe('support-file-validation-cancel-and-stale-selection', 'supported path',
  'Empty/invalid replacement is refused; Cancel and stale callback preserve original identity',
  { emptyError: noFile.session.records.receipts.intake.fileErrors.upload, invalidError: invalidFile.error,
    staleCallbackIgnored: stale === session, cancelDestination: cancelled.destination,
    sourceIdAfterCancel: getReceipt(cancelled.session, 'office').sourceId })

// Validate the missing two-amount consistency branch without inventing a tax rate.
const receipt = getReceipt(initial(), 'internet')
const errors = validateReceipt(receipt, { ...receipt.values, net: '100.00', tax: '', total: '1.00' }, true)
observe('partial-amount-validation-limit', 'observation only', 'A missing tax does not itself invent a tax rule',
  { input: { net: '100.00', tax: '', total: '1.00' }, errors })

session = initial()
session = field(session, 'receipt_review', 'input_287', 'EDITED-REF')
session = act(session, 'receipt_review', 'button_301').session
assert.equal(getReceipt(session, 'office').values.reference, 'EDITED-REF')
assert.ok(receiptNavigationPath('receipt_review', session).includes('receipt=office'))
observe('support-save-and-route', 'supported path', 'Receipt corrections commit and the route retains the receipt ID',
  { reference: getReceipt(session, 'office').values.reference, route: receiptNavigationPath('receipt_review', session),
    history: getReceipt(session, 'office').history })
session = field(session, 'receipt_edit_ready', 'input_376', 'DISCARD-ME')
session = act(session, 'receipt_edit_ready', 'button_388').session
assert.equal(getReceipt(session, 'office').values.reference, 'EDITED-REF')
assert.equal(session.records.receipts.drafts.office, undefined)
let jpy = field(initial(), 'receipt_jpy', 'input_2014', '1.50')
jpy = act(jpy, 'receipt_jpy', 'button_2016').session
assert.equal(jpy.records.receipts.drafts.tokyo.errors.total, 'amount')
jpy = field(jpy, 'receipt_jpy', 'input_2014', '1500')
jpy = act(jpy, 'receipt_jpy', 'button_2016').session
assert.equal(getReceipt(jpy, 'tokyo').status, 'Ready')
observe('support-cancel-and-currency-precision', 'supported path', 'Cancel discards only pending correction; JPY refuses fractions',
  { savedReference: getReceipt(session, 'office').values.reference, draftRemoved: !session.records.receipts.drafts.office,
    correctedJpy: getReceipt(jpy, 'tokyo').values.total, status: getReceipt(jpy, 'tokyo').status })

session = initial()
session = field(session, 'receipt_filters', 'input_65', '')
session = field(session, 'receipt_filters', 'select_71', 'EUR')
session = act(session, 'receipt_filters', 'button_73').session
assert.deepEqual(receiptRows(list(session).screen), ['eurotrain'])
const goodFilter = session.records.receipts.filter
session = field(session, 'receipt_filters', 'input_66', '2026-12-01')
session = field(session, 'receipt_filters', 'input_67', '2026-11-01')
const invalidRange = act(session, 'receipt_filters', 'button_73')
assert.equal(invalidRange.destination, 'receipt_filters')
assert.deepEqual(invalidRange.session.records.receipts.filter, goodFilter)
session = manual(initial(), 'BULK-001')
session = field(session, 'receipt_bulk', 'collection-select:receipts:manual-1', 'true')
session = act(session, 'receipt_bulk', 'button_547').session
session = field(session, 'bulk_category', 'select_551', 'Travel')
session = act(session, 'bulk_category', 'button_552').session
assert.equal(getReceipt(session, 'manual-1').values.category, 'Travel')
assert.equal(getReceipt(session, 'harbour').values.category, 'Meals')
observe('support-filter-and-selected-bulk', 'supported path', 'Filter scopes committed records; invalid range and unselected records stay unchanged',
  { euroIds: ['eurotrain'], rangeError: invalidRange.session.records.collections.receipts.errors,
    updatedCategory: getReceipt(session, 'manual-1').values.category,
    untouchedHarbourCategory: getReceipt(session, 'harbour').values.category })

const result = { sourceRevision: revision, sourceTree: git('rev-parse', `${revision}^{tree}`),
  cwd: repo, branch: git('branch', '--show-current'), node: process.version,
  host: process.env.COMPUTERNAME, method: 'pinned Git-object VM reducer/projection and Blob probes; no browser',
  results, loadedSourceSha256: hashes }
mkdirSync(output, { recursive: true })
writeFileSync(resolve(output, 'results.json'), `${JSON.stringify(result, null, 2)}\n`)
console.log(JSON.stringify({ sourceRevision: revision, sourceTree: result.sourceTree,
  results: results.map(({ id, kind }) => ({ id, kind })), output: resolve(output, 'results.json') }, null, 2))
