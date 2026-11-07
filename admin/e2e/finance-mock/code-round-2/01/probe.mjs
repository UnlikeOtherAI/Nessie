import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'
import vm from 'node:vm'
import assert from 'node:assert/strict'

// Bounded source/reducer probe. No application server, dependency directory or upstream execution.
const repo = String.raw`C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const output = String.raw`D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\01-home-access`
const prefix = 'admin/src/components/features/finance/'
const pages = `access_lost clients clients_customer clients_finance_off finance_menu finance_off offline
overview overview_customise overview_empty permission_readonly permitted_teams readonly_agent readonly_finance
readonly_menu readonly_receipts readonly_source readonly_source_2 readonly_source_2_download readonly_source_download
readonly_teams retail_account retail_account_new retail_accounts retail_capture retail_clients retail_configured
retail_empty retail_invoices retail_menu retail_preferences retail_receipt_ready retail_receipt_review retail_receipts
retail_reports retail_schedules retail_setup retail_suppliers retail_switch retail_transactions rollout_review
team_other team_switch`.split(/\s+/)
const read = path => execFileSync('git', ['-C', repo, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 30_000_000 })
const cache = new Map()
const load = path => {
  if (cache.has(path)) return cache.get(path)
  let module
  if (path === 'react') {
    module = new vm.SyntheticModule(['useSyncExternalStore'], function () {
      this.setExport('useSyncExternalStore', (_subscribe, get) => get())
    }, { identifier: path })
  } else if (path.endsWith('.json')) {
    module = new vm.SyntheticModule(['default'], function () {
      this.setExport('default', JSON.parse(read(path)))
    }, { identifier: path })
  } else {
    module = new vm.SourceTextModule(stripTypeScriptTypes(read(path)), { identifier: path })
  }
  cache.set(path, module)
  return module
}
const main = load(`${prefix}finance-transition.ts`)
const linker = (specifier, parent) => {
  if (specifier === 'react') return load('react')
  const target = resolve('/', parent.identifier, '..', specifier).replaceAll('\\', '/').replace(/^[A-Z]:/, '').slice(1)
  return load(/\.(json|ts)$/.test(target) ? target : `${target}.ts`)
}
await main.link(linker)
await main.evaluate()
const extra = async file => {
  const module = load(file)
  if (module.status === 'unlinked') await module.link(linker)
  if (module.status === 'linked') await module.evaluate()
  return module.namespace
}
const { applyFinanceCommand, resolveFinanceDestination } = main.namespace
const { projectFinanceRecords } = await extra(`${prefix}finance-record-presentation.ts`)
const { financePresentation } = await extra(`${prefix}mock-presentation.ts`)
const { receiptSourceImage } = await extra(`${prefix}receipt-record.ts`)
const { initialFinanceRecords } = await extra(`${prefix}finance-records.ts`)
const { setFinanceSearch } = await extra(`${prefix}finance-search.ts`)
const { visibleNode, boundProps } = await extra(`${prefix}mock-types.ts`)
const desktop = JSON.parse(read(`${prefix}data/desktop.json`))
const mobile = JSON.parse(read(`${prefix}data/mobile.json`))
const navigation = JSON.parse(read(`${prefix}data/navigation.json`))
const defaults = JSON.parse(read(`${prefix}data/manifest.json`)).defaults
const initial = () => ({ state: { ...defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), menuScreen: 'overview', epoch: 0 })
const flatten = nodes => (nodes ?? []).flatMap(node => [node, ...flatten(node.children)])
const find = (screen, id) => flatten([...desktop[screen].context, ...desktop[screen].content])
  .find(node => node.id === id)
const act = (session, screen, id) => {
  const node = find(screen, id)
  if (!node) throw new Error(`Missing authored control ${screen}:${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
const field = (session, screen, id, value) => setFinanceSearch(session, screen, id, value)
const project = (session, screen) => projectFinanceRecords(desktop[screen], screen, session)
const text = screen => flatten(screen.content).map(node => String(node.props?.text ?? node.props?.value ?? ''))
  .filter(Boolean).join(' | ')
const results = []
const check = (id, expected, observed, defectObserved) => results.push({ id, expected, observed,
  result: defectObserved ? 'defect reproduced' : 'supported path' })
const support = (id, expected, observed, condition) => {
  assert.equal(condition, true, `Supported-path regression: ${id}`)
  check(id, expected, observed, false)
}

let session = initial()
session = field(session, 'overview_customise', 'checkbox_1062', 'false')
session = field(session, 'overview_customise', 'checkbox_1067', 'true')
session = act(session, 'overview_customise', 'button_1070').session
check('overview-save', 'Hide Needs review; show account balances',
  { needsReviewStillVisible: text(project(session, 'overview')).includes('4 receipts'),
    selectedCheckbox: session.fields['overview_customise:checkbox_1067'] },
  text(project(session, 'overview')).includes('4 receipts'))
session = act(session, 'overview_customise', 'button_1071').session
check('overview-restore', 'Restore checkbox defaults and rendered sections',
  { uncheckedDefault: session.fields['overview_customise:checkbox_1062'],
    checkedNondefault: session.fields['overview_customise:checkbox_1067'] },
  session.fields['overview_customise:checkbox_1067'] === 'true')

session = field(initial(), 'retail_setup', 'select_1921', 'EUR')
session = act(session, 'retail_setup', 'button_1923').session
check('retail-currency', 'Configured Retail reports EUR',
  { savedFlag: session.state.retail_setup_done, selected: session.fields['retail_setup:select_1921'],
    readback: text(project(session, 'retail_configured')) }, text(project(session, 'retail_configured')).includes('GBP'))
session = field(session, 'retail_account_new', 'input_3614', 'Market cash')
session = field(session, 'retail_account_new', 'input_3616', '45.67')
session = act(session, 'retail_account_new', 'button_3617').session
check('retail-account', 'Created account reads Market cash / GBP 45.67',
  { created: session.state.retail_account_created, readback: text(project(session, 'retail_account')) },
  !text(project(session, 'retail_account')).includes('Market cash'))
let invalid = field(initial(), 'retail_account_new', 'input_3614', '')
invalid = field(invalid, 'retail_account_new', 'input_3616', 'not-money')
const invalidCreate = act(invalid, 'retail_account_new', 'button_3617')
check('retail-account-invalid', 'Stay in editor with invalid name/balance',
  { destination: invalidCreate.destination, created: invalidCreate.session.state.retail_account_created },
  invalidCreate.destination === 'retail_account')

session = field(initial(), 'offline', 'input_2407', '999.99')
const retry = act(session, 'offline', 'button_2409')
check('offline-retry', 'Retry preserves entered total in OL-1082',
  { destination: retry.destination, officeTotal: retry.session.records.office.total,
    reviewTotal: retry.session.fields['receipt_review:input_293'] ?? retry.session.records.office.total },
  retry.session.records.office.total === '120.00')
const keep = act(session, 'offline', 'button_2410')
check('offline-keep-editing', 'Keep editing opens the pending value',
  { destination: keep.destination, reviewTotal: keep.session.records.office.total },
  keep.session.records.office.total === '120.00')

session = field(initial(), 'receipt_review', 'input_293', '126.00')
const switched = act(session, 'team_switch', 'button_2412')
const returnedToStudio = act(switched.session, 'team_other', 'button_1750')
check('team-save-switch', 'Save the receipt checkpoint before showing Retail',
  { destination: switched.destination, officeTotal: switched.session.records.office.total,
    draft: switched.session.fields['receipt_review:input_293'], saved: switched.session.savedFields,
    returnDestination: returnedToStudio.destination, reopenedTotal: returnedToStudio.session.records.office.total },
  switched.session.records.office.total === '120.00')
session = field(session, 'retail_setup', 'select_1921', 'EUR')
const discard = act(session, 'team_switch', 'button_1747')
check('team-discard-scope', 'Discard Studio receipt without erasing another form scope',
  { retailBefore: session.fields['retail_setup:select_1921'], retailAfter: discard.session.fields['retail_setup:select_1921'] ?? null,
    officeTotal: discard.session.records.office.total }, !discard.session.fields['retail_setup:select_1921'])

session = initial()
session = act(session, 'receipt_review', 'button_302').session
session = act(session, 'payment_link_013', 'button_3276').session
session = act(session, 'payment_link_confirm', 'button_1886').session
check('overview-after-completions', 'Overview updates completed receipt/invoice counts',
  { officeReady: session.state.office_ready, invoice013Paid: session.state.invoice_013_paid,
    dashboard: text(project(session, 'overview')).split(' | ').filter(s => /receipts|entries|1,050/.test(s)) },
  text(project(session, 'overview')).includes('4 receipts') && text(project(session, 'overview')).includes('£1,050.00'))

session = field(initial(), 'retail_capture', 'upload_3621', 'my-selected-receipt.pdf')
session = act(session, 'retail_capture', 'button_3622').session
session = act(session, 'retail_receipt_review', 'button_3625').session
check('retail-source-identity', 'Review/readback names the picked file, with an inspectable authored original',
  { selected: session.fields['retail_capture:upload_3621'], ready: text(project(session, 'retail_receipt_ready')),
    originalImage: Boolean(receiptSourceImage(project(session, 'retail_receipt_review'))) },
  text(project(session, 'retail_receipt_ready')).includes('Retail-parking.jpg'))
const emptyUpload = act(initial(), 'retail_capture', 'button_3622')
check('retail-empty-upload', 'No file must remain at capture or explicitly choose the fixed authored source',
  { destination: emptyUpload.destination }, emptyUpload.destination === 'retail_receipt_review')

const page2 = project(initial(), 'readonly_source_2')
check('readonly-page2-download', 'Page 2 download has actual local source bytes',
  { imageId: receiptSourceImage(page2)?.id, hasSource: Boolean(receiptSourceImage(page2)?.props?.src),
    fallbackDestination: act(initial(), 'readonly_source_2', 'button_2959').destination },
  !receiptSourceImage(page2)?.props?.src)

session = act(initial(), 'invoice_credit_review', 'button_1774').session
check('clients-credit-summary', 'Credit/refund lifecycle appears consistently in Clients',
  { customer: text(project(session, 'clients_customer')).split(' | ').filter(s => /outstanding|INV-014/.test(s)),
    creditedSummary: session.state.invoice_014_summary,
    destination: resolveFinanceDestination('invoice', session) },
  text(project(session, 'clients_customer')).includes('£750.00 outstanding'))
session = act(initial(), 'invoice_design_edit', 'button_3464').session
check('clients-design-draft', 'Clients opens the saved design draft and shows its 540 GBP amount',
  { customer: text(project(session, 'clients_customer')).split(' | ').filter(s => /540|600/.test(s)),
    variant: session.state.invoice_015_view, destination: resolveFinanceDestination('invoice_draft', session) },
  resolveFinanceDestination('invoice_draft', session) === 'invoice_draft')

const readonlyIds = ['readonly_finance', 'permission_readonly', 'readonly_agent', 'readonly_receipts',
  'readonly_menu', 'readonly_teams', 'readonly_source', 'readonly_source_2',
  'readonly_source_download', 'readonly_source_2_download']
support('readonly-menu-continuity', 'All authored view-only destinations remain view-only',
  Object.fromEntries(readonlyIds.map(id => [id, [...new Set(Object.values(navigation.destinations[id]))]])),
  readonlyIds.every(id => Object.values(navigation.destinations[id])
    .every(target => ['readonly_finance', 'readonly_receipts'].includes(target))))

session = field(initial(), 'receipt_review', 'input_286', 'OfficeLab revised')
session = field(session, 'receipt_review', 'input_293', '126.00')
session = act(session, 'receipt_review', 'button_301').session
support('ordinary-receipt-save', 'Ordinary Save consumes fields into the record and list',
  { supplier: session.records.office.supplier, total: session.records.office.total,
    listHasSupplier: text(project(session, 'receipts')).includes('OfficeLab revised') },
  session.records.office.total === '126.00' && text(project(session, 'receipts')).includes('OfficeLab revised'))
session = act(initial(), 'payment_link_013', 'button_3276').session
support('clients-paid-013', 'Ordinary Clients reopens completed INV-013',
  { destination: resolveFinanceDestination('invoice_overdue', session),
    rowHasZeroRemaining: text(project(session, 'clients_customer')).includes('£0.00 remaining') },
  resolveFinanceDestination('invoice_overdue', session) === 'invoice_013_paid'
    && text(project(session, 'clients_customer')).includes('£0.00 remaining'))
const gate = await extra('admin/src/navigation/section-feature-flags.ts')
support('superuser-flag', 'Finance enabled only for the supplied superuser truth value',
  { member: gate.sectionFeatureEnabled('finance', false), superuser: gate.sectionFeatureEnabled('finance', true) },
  !gate.sectionFeatureEnabled('finance', false) && gate.sectionFeatureEnabled('finance', true))
const assets = await extra(`${prefix}finance-source-assets.ts`)
const localOriginal = assets.financeSourceBlob(receiptSourceImage(desktop.readonly_source).props.src)
support('readonly-first-page-local-bytes', 'First-page source supplies a nonempty local SVG blob',
  { type: localOriginal.type, size: localOriginal.size }, localOriginal.type === 'image/svg+xml' && localOriginal.size > 0)
const available = (screen, session, id) => visibleNode(find(screen, id), session.state)
session = act(initial(), 'retail_account_new', 'button_3617').session
support('retail-account-doorway', 'Account link appears only after creation flag',
  { before: available('retail_accounts', initial(), 'button_3631'),
    after: available('retail_accounts', session, 'button_3631') },
  !available('retail_accounts', initial(), 'button_3631') && available('retail_accounts', session, 'button_3631'))
session = act(initial(), 'retail_receipt_review', 'button_3625').session
support('retail-ready-is-not-posting', 'Ready reveals the receipt and creates no cash movement',
  { receiptCreated: session.state.retail_receipt_created, movements: Object.keys(session.records.movements).length },
  session.state.retail_receipt_created === true && Object.keys(session.records.movements).length === 0)
const fieldKinds = ['checkbox', 'input', 'select', 'textarea', 'upload']
const lostPhoneFields = pages.flatMap(id => {
  const desktopFields = new Set(flatten(desktop[id].content).filter(n => fieldKinds.includes(n.component)).map(n => n.id))
  return flatten(mobile[`m_${id}`].content).filter(n => fieldKinds.includes(n.component) && !desktopFields.has(n.id))
    .map(n => `${id}:${n.id}`)
})
support('phone-field-inventory', 'Every assigned original phone field exists in canonical desktop body',
  { lostPhoneFields }, lostPhoneFields.length === 0)

const store = await extra(`${prefix}mock-store.ts`)
const content = await extra('admin/src/lib/team-content-context.ts')
const identity = teamId => ({ apiOrigin: 'https://example.invalid', userId: 'local-probe', organizationId: 'org', teamId })
content.activateTeamContent(identity('one'))
store.updateFinanceMock(current => ({ ...current, records: { ...current.records,
  office: { ...current.records.office, total: '777.00' } }, fields: { 'retail_setup:select_1921': 'EUR' } }))
const before = store.useFinanceMock()
content.activateTeamContent(identity('two'))
const after = store.useFinanceMock()
support('actual-team-retirement', 'New admitted team resets Finance records, fields and menu',
  { before: before.records.office.total, after: after.records.office.total,
    fieldCount: Object.keys(after.fields).length, menu: after.menuScreen, epochIncreased: after.epoch > before.epoch },
  after.records.office.total === '120.00' && Object.keys(after.fields).length === 0
    && after.menuScreen === 'overview' && after.epoch > before.epoch)

const inventory = pages.map(id => {
  const yaml = read(`docs/plans/2026-11-04-finance/wireframes/pages/${id}.yaml`).split('\n')
  const present = financePresentation(project(initial(), id))
  const nodes = flatten([...desktop[id].context, ...present.content])
  const controls = nodes.filter(n => n.interaction || ['checkbox', 'input', 'select', 'textarea', 'upload'].includes(n.component))
    .map(n => ({ id: n.id, component: n.component, line: yaml.findIndex(l => l.includes(`id: ${n.id}`)) + 1,
      props: n.props, visibility: n.visibility, bindings: n.stateBindings, actions: n.interaction }))
  const mobileControls = flatten(mobile[`m_${id}`].content).filter(n => n.interaction
    || ['checkbox', 'input', 'select', 'textarea', 'upload'].includes(n.component))
    .filter(n => !n.id.includes('help'))
  return { id, controls, phoneOriginalControlIds: mobileControls.map(n => n.id),
    sidebar: navigation.destinations[id], restricted: navigation.restricted.includes(id) }
})
mkdirSync(output, { recursive: true })
writeFileSync(resolve(output, 'probe-results.json'), JSON.stringify({ revision, node: process.version,
  scope: 'Pinned reducers, projections and structural inspection; no React/browser/upstream runtime', results }, null, 2))
writeFileSync(resolve(output, 'coverage-inventory.json'), JSON.stringify({ revision, pages: inventory }, null, 2))
console.log(JSON.stringify({ revision, assignedPages: inventory.length, results }, null, 2))
