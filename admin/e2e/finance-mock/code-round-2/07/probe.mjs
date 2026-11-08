// Bounded source probe: no workspace modules/dependencies, servers or financial APIs.
// Every product module is read by git show from the immutable reviewed revision.
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm'
import { stripTypeScriptTypes } from 'node:module'
import { posix } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { source, data, mobile, screenNodes, flatten, revision, repository } from './inspect.mjs'

const context = createContext({ console, Blob, TextDecoder, TextEncoder, Uint8Array,
  atob, btoa, Intl, crypto, AbortController, DOMException, URL })
const modules = new Map()
const hashes = {}
const get = path => {
  if (modules.has(path)) return modules.get(path)
  let module
  if (path === 'react') {
    module = new SyntheticModule(['useSyncExternalStore'], function () {
      this.setExport('useSyncExternalStore', (_subscribe, snapshot) => snapshot())
    }, { context, identifier: path })
  } else {
    const text = source(path)
    hashes[path] = execFileSync('git', ['-C', repository, 'rev-parse', `${revision}:${path}`],
      { encoding: 'utf8' }).trim()
    module = path.endsWith('.json') ? new SyntheticModule(['default'], function () {
      this.setExport('default', JSON.parse(text))
    }, { context, identifier: path }) : new SourceTextModule(stripTypeScriptTypes(text), { context, identifier: path })
  }
  modules.set(path, module)
  return module
}
const load = async path => {
  const root = get(path)
  if (root.status === 'unlinked') await root.link((specifier, parent) => {
    if (!specifier.startsWith('.')) return get(specifier)
    const resolved = posix.join(posix.dirname(parent.identifier), specifier)
    return get(/\.(json|ts)$/.test(resolved) ? resolved : `${resolved}.ts`)
  })
  if (root.status === 'linked') await root.evaluate()
  return root.namespace
}
const base = 'admin/src/components/features/finance/'
const { applyFinanceCommand, resolveFinanceDestination } = await load(`${base}finance-transition.ts`)
const { initialFinanceRecords, financeField } = await load(`${base}finance-records.ts`)
const { projectFinanceRecords } = await load(`${base}finance-record-presentation.ts`)
const { receiptFieldValues, receiptSourceImage } = await load(`${base}receipt-record.ts`)
const { visibleNode, visibleHeaderControls } = await load(`${base}mock-types.ts`)
const { financeSourceBlob } = await load(`${base}finance-source-assets.ts`)
const { setFinanceSearch } = await load(`${base}finance-search.ts`)
const defaults = JSON.parse(source(`${base}data/manifest.json`)).defaults
const initial = () => ({ state: { ...defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const press = (session, screen, id) => {
  const node = screenNodes(screen).find(item => item.id === id)
  if (!node) throw new Error(`Missing node ${screen}/${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
const project = (session, screen) => projectFinanceRecords(data[screen], screen, session)
const seen = (session, screen, id) => {
  const node = flatten(project(session, screen).content).find(item => item.id === id)
  return Boolean(node && visibleNode(node, session.state))
}
const results = []
const record = (id, expected, observed) => results.push({ id, expected, observed })

const changed = {
  select_374: 'Supplier invoice', input_375: 'Changed supplier', input_376: 'CHANGED-REF',
  input_377: '2026-11-03', select_378: 'EUR — Euro', input_380: '90.00', input_381: '18.00',
  input_382: '108.00', select_383: 'Software', input_384: 'Changed tag',
}
let edit = initial()
for (const [id, value] of Object.entries(changed)) edit = setFinanceSearch(edit, 'linked_receipt_edit', id, value)
const saved = press(edit, 'linked_receipt_edit', 'button_387')
record('C07-001-save', { supplier: changed.input_375, total: changed.input_382, fieldsConsumed: 10 },
  { destination: saved.destination, office: saved.session.records.office,
    reviewFields: receiptFieldValues('receipt_review', saved.session),
    linkedEditorDefaults: receiptFieldValues('linked_receipt_edit', saved.session),
    strandedFields: Object.keys(saved.session.fields).filter(key => key.startsWith('linked_receipt_edit:')).length })
const cancelled = press(edit, 'linked_receipt_edit', 'button_388')
record('C07-001-cancel', 'Reopening shows last committed supplier', {
  reopenedSupplier: financeField(cancelled.session, 'linked_receipt_edit', 'input_375', 'OfficeLab'),
  committedSupplier: cancelled.session.records.office.supplier,
})
record('C07-001-status', 'Re-review state is reflected beside linked evidence without posting cash', {
  needsReview: !saved.session.state.office_ready,
  evidenceStatus: screenNodes('transaction_evidence').find(node => node.id === 'text_3386').props.text,
  transactionReceiptStatus: screenNodes('transaction').find(node => node.id === 'text_608').props.text,
  movementCount: Object.keys(saved.session.records.movements).length,
})

const linked = { ...initial(), state: { ...defaults, office_ready: true, office_review_linked: true,
  evidence_linked: true } }
const unlinkedDraft = press(linked, 'new_transaction_evidence', 'button_3393')
record('C07-002-draft-leaks', 'Unsaved new transaction changes do not remove saved transaction evidence', {
  destination: unlinkedDraft.destination,
  savedTransactionEvidenceVisible: seen(unlinkedDraft.session, 'transaction', 'section_610'),
  savedEvidenceHubVisible: seen(unlinkedDraft.session, 'transaction_evidence', 'section_3390'),
  originalDestination: resolveFinanceDestination('receipt_source', unlinkedDraft.session),
})
const pendingUnlink = press(initial(), 'transaction_evidence', 'button_3393')
const restoredDraft = press(pendingUnlink.session, 'transaction_evidence_pick', 'section_3400')
record('C07-002-relink', 'Relink restores the association used for later review', {
  evidenceLinked: restoredDraft.session.state.evidence_linked,
  reviewLinked: restoredDraft.session.state.office_review_linked,
  afterMarkReady: press(restoredDraft.session, 'receipt_review', 'button_302').session.state.evidence_linked,
})

for (const screen of ['transaction_evidence_attach', 'new_transaction_evidence_attach']) {
  const empty = { ...initial(), state: { ...defaults, evidence_linked: false } }
  const emptyAttach = press(empty, screen, 'button_3404')
  const selected = setFinanceSearch(empty, screen, 'upload_3403', 'Personal invoice.pdf')
  const attached = press(selected, screen, 'button_3404')
  record(`C07-003-${screen}`, 'Attach requires a valid selection and retains selected file identity/bytes', {
    emptySelectionLinked: emptyAttach.session.state.evidence_linked,
    selectedLinked: attached.session.state.evidence_linked,
    recordsChanged: JSON.stringify(selected.records) !== JSON.stringify(attached.session.records),
    displayedSource: screenNodes(screen.startsWith('new_') ? 'evidence_view_new' : 'evidence_view_edit')
      .find(node => node.id === 'paragraph_446').props.text,
    filenameRetainedOnlyInForm: attached.session.fields[`${screen}:upload_3403`],
  })
}

for (const screen of ['receipt_source', 'receipt_source_2', 'linked_receipt_source', 'linked_receipt_source_2',
  'evidence_view_edit', 'evidence_view_edit_2', 'evidence_view_new', 'evidence_view_new_2', 'credit_note_source']) {
  const image = receiptSourceImage(project(initial(), screen))
  const hasSource = typeof image?.props?.src === 'string'
  const action = screenNodes(screen).find(node => node.interaction?.some(item => item.targetRoute?.endsWith('_download')))
  const blob = hasSource ? financeSourceBlob(image.props.src) : null
  record(`C07-004-${screen}`, 'A download delivers this retained source or reports unavailable with recovery', {
    hasSource, blobMime: blob?.type, blobSize: blob?.size,
    fallbackDestination: action.interaction.find(item => item.type === 'navigation').targetRoute,
    destinationHasFileAction: screenNodes(action.interaction.find(item => item.type === 'navigation').targetRoute)
      .some(node => node.component === 'upload' || typeof node.props?.src === 'string'),
  })
}

const deleted = press(linked, 'receipt_delete', 'button_393').session
record('C07-005-delete', 'Deleted source is excluded from picker and all source entry points', {
  canonicalSource: resolveFinanceDestination('receipt_source', deleted),
  evidenceSource: resolveFinanceDestination('evidence_view_edit', deleted),
  evidenceSource2: resolveFinanceDestination('evidence_view_new_2', deleted),
  linkedEditor: resolveFinanceDestination('linked_receipt_edit', deleted),
  deletedStillSelectable: seen(deleted, 'transaction_evidence_pick', 'section_3400'),
})
const resurrected = press(deleted, 'transaction_evidence_pick', 'section_3400')
record('C07-005-resurrection', 'Picker cannot relink a removed source', {
  officeDeleted: resurrected.session.state.office_deleted,
  evidenceLinked: resurrected.session.state.evidence_linked,
  evidenceSourceVisible: seen(resurrected.session, 'transaction_evidence', 'section_3390'),
  existingMovementRetained: resolveFinanceDestination('transaction', deleted),
})

const { useFinanceMock, updateFinanceMock } = await load(`${base}mock-store.ts`)
const { activateTeamContent, retireTeamContent, readTeamContentContext } = await load('admin/src/lib/team-content-context.ts')
activateTeamContent({ apiOrigin: 'https://example.invalid', userId: 'local-review', organizationId: 'org', teamId: 'a' })
updateFinanceMock(() => resurrected.session)
const previousEpoch = useFinanceMock().epoch
const previousContext = readTeamContentContext()
retireTeamContent()
activateTeamContent({ apiOrigin: 'https://example.invalid', userId: 'local-review', organizationId: 'org', teamId: 'b' })
const reset = useFinanceMock()
record('positive-team-reset', 'Retirement aborts old context and resets all Finance fields and record state', {
  epochAdvanced: reset.epoch > previousEpoch, oldContextAborted: previousContext.signal.aborted,
  officeDeleted: reset.state.office_deleted ?? false, fields: Object.keys(reset.fields), office: reset.records
    .office.supplier,
})
const localUnlink = press(linked, 'transaction_evidence', 'button_3393')
const returnBack = press(localUnlink.session, 'transaction_evidence_unlinked', 'button_12515')
record('positive-unlink-back', 'Unlink hides evidence, retains source/cash and Back does not reattach', {
  evidenceVisible: seen(returnBack.session, 'transaction_evidence', 'section_3390'),
  original: resolveFinanceDestination('receipt_source', returnBack.session),
  movement: resolveFinanceDestination('transaction', returnBack.session),
  recordsUnchanged: JSON.stringify(returnBack.session.records) === JSON.stringify(linked.records),
})
let unsaved = setFinanceSearch(initial(), 'transaction_edit', 'input_638', '245.00')
unsaved = press(unsaved, 'transaction_evidence', 'section_3390').session
unsaved = press(unsaved, 'evidence_view_edit', 'button_448').session
unsaved = press(unsaved, 'evidence_view_edit_2', 'button_453').session
record('positive-form-return', 'Evidence navigation retains unsaved transaction fields', {
  amount: financeField(unsaved, 'transaction_edit', 'input_638'),
})
const header = visibleHeaderControls(data.receipt_source.content[0].children, linked.state)
record('positive-ready-source-back', 'Ready linked source returns to linked receipt', {
  target: header.find(node => node.props.label === 'Back').interaction[0].targetRoute,
})

const owned = ['credit_note_download', 'credit_note_source', 'evidence_view_edit', 'evidence_view_edit_2',
  'evidence_view_edit_2_download', 'evidence_view_edit_download', 'evidence_view_new', 'evidence_view_new_2',
  'evidence_view_new_2_download', 'evidence_view_new_download', 'linked_receipt_edit', 'linked_receipt_source',
  'linked_receipt_source_2', 'linked_receipt_source_2_download', 'linked_receipt_source_download',
  'new_transaction_evidence', 'new_transaction_evidence_attach', 'new_transaction_evidence_pick',
  'new_transaction_evidence_unlinked', 'receipt_source', 'receipt_source_2', 'receipt_source_2_download',
  'receipt_source_download', 'transaction_evidence', 'transaction_evidence_attach', 'transaction_evidence_pick',
  'transaction_evidence_unlinked']
const pages = owned.map(id => ({ id, mobilePresent: Boolean(mobile[`m_${id}`]),
  fields: screenNodes(id).filter(node => ['input', 'select', 'checkbox', 'textarea', 'upload'].includes(node.component))
    .map(node => ({ id: node.id, label: node.props.label, options: node.props.options })),
  actions: screenNodes(id).filter(node => node.interaction?.length)
    .map(node => ({ id: node.id, actions: node.interaction })),
}))
const observations = Object.fromEntries(results.map(result => [result.id, result.observed]))
const checks = [
  ['linked editor consumes saved values', observations['C07-001-save'].office.supplier === changed.input_375],
  ['linked editor cancels draft', observations['C07-001-cancel'].reopenedSupplier === 'OfficeLab'],
  ['new draft does not unlink existing movement', observations['C07-002-draft-leaks'].savedTransactionEvidenceVisible],
  ['relinked evidence survives review', observations['C07-002-relink'].afterMarkReady],
  ['empty attachment is refused', !observations['C07-003-transaction_evidence_attach'].emptySelectionLinked],
  ['selected attachment enters source record', observations['C07-003-transaction_evidence_attach'].recordsChanged],
  ['deleted receipt excluded from evidence picker', !observations['C07-005-delete'].deletedStillSelectable],
  ['removed evidence cannot be resurrected', !observations['C07-005-resurrection'].evidenceLinked],
  ['old team context is aborted', observations['positive-team-reset'].oldContextAborted],
  ['team reset clears form state', observations['positive-team-reset'].fields.length === 0],
  ['unlink Back does not reattach', !observations['positive-unlink-back'].evidenceVisible],
  ['evidence navigation retains transaction draft', observations['positive-form-return'].amount === '245.00'],
].map(([name, passed]) => ({ name, passed }))
for (const path of [`${base}data/desktop.json`, `${base}data/mobile.json`, `${base}data/manifest.json`]) {
  hashes[path] = execFileSync('git', ['-C', repository, 'rev-parse', `${revision}:${path}`], { encoding: 'utf8' }).trim()
}
const output = { revision, repository, reportWorktreeBase: 'fb8e7bf570c6b24706d88ebfc86517765ef3ba50',
  runtime: process.version, method: 'Immutable git-show modules; TS types stripped by Node; pure transitions/projections executed. '
    + 'React useSyncExternalStore shim only for store snapshot; no React/DOM/browser execution.',
  hashes, pages, checks, results }
const directory = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/code-round-2/07-source-evidence'
mkdirSync(directory, { recursive: true })
writeFileSync(`${directory}/probe-results.json`, `${JSON.stringify(output, null, 2)}\n`)
console.log(JSON.stringify({ revision, pages: pages.length, probes: results.length, output: `${directory}/probe-results.json`,
  checks, results }, null, 2))
process.exitCode = checks.every(check => check.passed) ? 0 : 1
