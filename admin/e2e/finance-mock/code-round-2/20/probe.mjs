// Read-only pinned-source probes; no product imports or installed dependencies.
// Run: node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/20/probe.mjs
import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm'
import { webcrypto } from 'node:crypto'
import { posix } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'

const repository = String.raw`C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const output = String.raw`D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\20-agents-scenarios`
const root = 'admin/src/components/features/finance/'
const read = path => execFileSync('git', ['-C', repository, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
const context = createContext({ console, crypto: webcrypto, Intl, AbortController, DOMException,
  TextEncoder, TextDecoder, Blob, atob, btoa })
const modules = new Map()
const moduleFor = path => {
  if (modules.has(path)) return modules.get(path)
  let module
  if (path === 'react') {
    module = new SyntheticModule(['useSyncExternalStore'], function () {
      this.setExport('useSyncExternalStore', (_subscribe, snapshot) => snapshot())
    }, { context, identifier: path })
  } else if (path.endsWith('.json')) {
    module = new SyntheticModule(['default'], function () {
      this.setExport('default', JSON.parse(read(path)))
    }, { context, identifier: path })
  } else {
    module = new SourceTextModule(stripTypeScriptTypes(read(path)), { context, identifier: path })
  }
  modules.set(path, module)
  return module
}
const entry = new SourceTextModule([
  "export * as transition from './finance-transition'",
  "export * as records from './finance-records'",
  "export * as projection from './finance-record-presentation'",
  "export * as presentation from './mock-presentation'",
  "export * as types from './mock-types'",
  "export * as search from './finance-search'",
  "export * as inventory from './finance-inventory'",
  "export * as store from './mock-store'",
  "export * as team from '../../../lib/team-content-context'",
].join('\n'), { context, identifier: `${root}probe-entry.ts` })
await entry.link((specifier, referencing) => {
  if (specifier === 'react') return moduleFor(specifier)
  let path = posix.normalize(posix.join(posix.dirname(referencing.identifier), specifier))
  if (!/\.(?:ts|json)$/.test(path)) path += '.ts'
  return moduleFor(path)
})
await entry.evaluate()
const { transition, records, projection, presentation, types, search, inventory, store, team } = entry.namespace
const desktop = JSON.parse(read(`${root}data/desktop.json`))
const mobile = JSON.parse(read(`${root}data/mobile.json`))
const defaults = JSON.parse(read(`${root}data/manifest.json`)).defaults
const pages = ('agent_access agent_capabilities agent_chart agent_credit agent_denied agent_export '
  + 'agent_export_done agent_export_failed agent_export_running agent_file agent_file_downloaded '
  + 'agent_personal agent_picker agent_received agent_reminder agent_report_request agent_request '
  + 'agent_result agent_review agent_review_queue agent_send agent_sent agent_tags agent_xero '
  + 'xero_delivery_failed xero_delivery_uncertain xero_draft_reconnect').split(' ')
const initial = () => ({ state: { ...defaults }, records: records.initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const allNodes = nodes => nodes.flatMap(node => [node, ...allNodes(node.children ?? [])])
const projected = (screen, session) => projection.projectFinanceRecords(desktop[screen], screen, session)
const presented = (screen, session) => presentation.financePresentation(projected(screen, session)).content
const visible = (nodes, session) => nodes.flatMap(node => types.visibleNode(node, session.state)
  ? [{ ...node, props: types.boundProps(node, session.state), children: visible(node.children ?? [], session) }] : [])
const nodes = (screen, session) => allNodes(visible(presented(screen, session), session))
const click = (session, screen, id) => {
  const node = nodes(screen, session).find(node => node.id === id)
  if (!node) throw new Error(`Missing visible control: ${screen}/${id}`)
  return transition.applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
const fill = (session, screen, id, value) => search.setFinanceSearch(session, screen, id, value)
const content = (screen, session) => nodes(screen, session).map(node => node.props?.text).filter(Boolean)
const findings = []
const observe = (id, evidence) => findings.push({ id, ...evidence })

let session = initial()
let next = click(session, 'agent_export', 'button_1675')
observe('C20-001', { destination: next.destination,
  visibleRunningControls: nodes(next.destination, next.session).filter(node => node.component === 'button')
    .map(node => ({ id: node.id, label: node.props.label, actions: node.interaction })),
  runningMutation: JSON.stringify(session) !== JSON.stringify(next.session) })

session = fill(initial(), 'agent_export', 'select_1671', 'All matching transactions')
session = fill(session, 'agent_export', 'input_1672', 'CSV: reference only')
next = click(session, 'agent_export', 'button_1675')
observe('C20-002', { storedFields: next.session.fields,
  resultText: content('agent_export_done', next.session),
  previewRows: nodes('agent_file', next.session).find(node => node.id === 'table_2399').props.rows,
  previewAfterOfficeDeletion: nodes('agent_file', { ...next.session,
    state: { ...next.session.state, office_deleted: true } }).find(node => node.id === 'table_2399').props.rows })
next = click(initial(), 'agent_file', 'button_1696')
observe('C20-003', { destination: next.destination,
  mutation: JSON.stringify(initial()) !== JSON.stringify(next.session),
  fileResult: content(next.destination, next.session),
  nativeDownloadGuard: read(`${root}FinanceMockScreen.tsx`).includes("target?.endsWith('_download')") })

session = initial()
for (const id of ['checkbox_1726', 'checkbox_1727', 'checkbox_1728', 'checkbox_1729', 'checkbox_1730']) {
  session = fill(session, 'agent_access', id, 'false')
}
next = click(session, 'agent_access', 'button_1731')
session = click(next.session, 'agent_access', 'button_1732').session
observe('C20-004', { savedFields: session.savedFields, retainedToggles: session.fields,
  approveDestination: click(session, 'agent_review', 'button_1659').destination,
  exportDestination: click(session, 'agent_export', 'button_1675').destination,
  xeroDestination: click(session, 'agent_xero', 'button_2517').destination })

session = initial()
for (const id of ['checkbox_543', 'checkbox_544', 'checkbox_545']) {
  session = fill(session, 'receipt_bulk', id, 'false')
}
next = click(session, 'receipt_bulk', 'button_546')
observe('C20-005', { retainedSelection: next.session.fields, destination: next.destination,
  proposal: content(next.destination, next.session),
  proposalRows: nodes(next.destination, next.session).find(node => node.id === 'table_1656').props.rows })

session = fill(initial(), 'receipt_review', 'select_294', 'Travel')
session = click(session, 'receipt_review', 'button_301').session
next = click(session, 'agent_review', 'button_1659')
const queueSession = { ...next.session, state: { ...next.session.state,
  office_ready: true, euro_ready: false, internet_is_ready: false } }
const queueResult = click(queueSession, 'agent_review_queue', 'button_4189')
observe('C20-006', { actualOfficeCategory: next.session.records.office.category,
  categorySavedFlag: next.session.state.office_category_saved, result: content('agent_result', next.session),
  queueAppliedOfficeFlag: queueResult.session.state.office_category_saved,
  queueEuroReady: queueResult.session.state.euro_ready,
  queueRecordsUnchanged: JSON.stringify(queueSession.records) === JSON.stringify(queueResult.session.records),
  reopenedProposal: nodes('agent_review', next.session).find(node => node.id === 'table_1656').props.rows })

session = fill(initial(), 'agent_send', 'input_1715', 'Please do not use the original wording; revised terms attached.')
next = click(session, 'agent_send', 'button_1717')
const sendBack = click(next.session, 'agent_sent', 'button_8380')
let reminder = fill(initial(), 'agent_reminder', 'input_2459', 'Second reminder')
reminder = fill(reminder, 'agent_reminder', 'textarea_2939', 'Pay only after we resolve the dispute.')
const reminderResult = click(reminder, 'agent_reminder', 'button_2462')
observe('C20-007', { sendStoredAsDraftOnly: next.session.fields,
  sentFlag: next.session.state.invoice_015_sent, sentResult: content('agent_sent', next.session),
  sendBackDestination: sendBack.destination,
  repeatSendVisible: nodes(sendBack.destination, sendBack.session).some(node => node.id === 'button_1717'),
  reminderStateChanged: JSON.stringify(reminder.state) !== JSON.stringify(reminderResult.session.state),
  reminderRecordsChanged: JSON.stringify(reminder.records) !== JSON.stringify(reminderResult.session.records) })

session = click(initial(), 'exchange_rate_edit', 'button_1471').session
session = fill(session, 'agent_report_request', 'input_3145', 'Explain the converted Euro cloud amount')
next = click(session, 'agent_report_request', 'finance-send-report')
observe('C20-008', { actualReport: nodes('report_income', session).filter(node =>
  ['stat_1334', 'stat_1335', 'alert_1339'].includes(node.id)).map(node => node.props),
  requestSummary: content('agent_report_request', session), receivedContext: next.session.state.finance_context,
  receivedTask: next.session.state.finance_task,
  backDestination: click(next.session, 'agent_received', 'button_3487').destination })

session = fill(initial(), 'agent_personal', 'textarea_2507', 'Explain this selected original')
session = click(session, 'agent_personal', 'button_2508').session
next = click(session, 'agent_personal', 'button_2509')
const cancelled = click(next.session, 'agent_picker', 'button_10419')
session = fill(session, 'agent_personal', 'textarea_2507', '')
const blank = click(session, 'agent_personal', 'button_2508')
observe('C20-009', { actorBeforePicker: next.session.state.finance_actor,
  actorAfterBack: cancelled.session.state.finance_actor, backDestination: cancelled.destination,
  blankSendDestination: blank.destination, blankSendReportedTask: blank.session.state.finance_task,
  staleTask: blank.session.state.finance_task === session.state.finance_task })

session = fill(initial(), 'receipt_review', 'input_291', '105.00')
session = fill(session, 'receipt_review', 'input_292', '21.00')
session = fill(session, 'receipt_review', 'input_293', '126.00')
session = click(session, 'receipt_review', 'button_301').session
next = click(session, 'agent_xero', 'button_2517')
const checked = click(initial(), 'xero_delivery_uncertain', 'button_3165')
observe('C20-010', { savedTotal: session.records.office.total,
  approval: content('agent_xero', session), result: content('receipt_xero_sent', next.session),
  approvalMutation: JSON.stringify(session) !== JSON.stringify(next.session),
  checkDestination: checked.destination,
  checkMutation: JSON.stringify(initial()) !== JSON.stringify(checked.session),
  reopenDestination: transition.resolveFinanceDestination('agent_xero', next.session),
  createStillVisible: nodes('agent_xero', next.session).some(node => node.id === 'button_2517') })

observe('C20-009-context', {
  creditBefore: initial().state.finance_context,
  creditAfterChange: click(initial(), 'agent_credit', 'button_1905').session.state.finance_context,
  chartAfterChange: click(initial(), 'agent_chart', 'button_1711').session.state.finance_context,
})

const support = []
const reconciledSend = click(initial(), 'invoice_delivery_uncertain', 'button_3159')
support.push({ capability: '03-003 reconciled invoice delivery flag',
  destination: reconciledSend.destination, sent: reconciledSend.session.state.invoice_015_sent,
  invoiceStatus: reconciledSend.session.state.invoice_015_status })
for (const [screen, field, button, actor] of [['agent_request', 'textarea_1615', 'button_1914', 'CFO'],
  ['agent_personal', 'textarea_2507', 'button_2508', 'Personal assistant']]) {
  const value = 'Vysvětli prosím vybrané doklady.'
  const sent = click(fill(initial(), screen, field, value), screen, button)
  support.push({ capability: 'Nonempty local request', screen, correctActor: sent.session.state.finance_actor === actor,
    correctTask: sent.session.state.finance_task === value,
    receivedReadback: content('agent_received', sent.session).includes(value) })
}
session = click(initial(), 'agent_tags', 'button_3568').session
support.push({ capability: 'Finite tag rename', tag: session.state.travel_tag,
  tagReadback: content('tags', session).includes('Work travel'),
  transactionReadback: content('transactions_tag_travel', session).includes('Work travel'),
  detailReadback: ['travel_train', 'travel_bus', 'travel_taxi'].map(screen =>
    ({ screen, tag: content(screen, session).includes('Work travel') })) })
team.activateTeamContent({ apiOrigin: 'https://example.invalid', userId: 'local-reviewer',
  organizationId: 'test-org', teamId: 'team-a' })
store.updateFinanceMock(value => fill(value, 'agent_personal', 'textarea_2507', 'Team A draft'))
const beforeRetirement = store.useFinanceMock()
team.retireTeamContent()
const afterRetirement = store.useFinanceMock()
support.push({ capability: 'Actual selected-team generation reset', before: beforeRetirement.fields,
  after: afterRetirement.fields, epochAdvanced: afterRetirement.epoch > beforeRetirement.epoch })
const phone = inventory.financeInventory(desktop, mobile)
const coverage = pages.map(id => ({ id,
  desktopBodyUsedOnPhone: JSON.stringify(phone[`m_${id}`].content) === JSON.stringify(desktop[id].content),
  fields: nodes(id, initial()).filter(node => ['input', 'textarea', 'select', 'checkbox'].includes(node.component))
    .map(node => ({ id: node.id, kind: node.component, label: node.props.label })),
  controls: nodes(id, initial()).filter(node => node.interaction?.length)
    .map(node => ({ id: node.id, label: node.props?.label, actions: node.interaction })) }))
const result = { revision, repository, host: execFileSync('hostname', { encoding: 'utf8' }).trim(),
  runtime: process.version, method: 'Exact git blobs, native TS type erasure, VM modules; React store hook stub only',
  exclusions: 'No React renderer, browser, provider, native app, server, dependency install or package test',
  findings, support, coverage }
mkdirSync(output, { recursive: true })
writeFileSync(`${output}\\probe-results.json`, JSON.stringify(result, null, 2) + '\n')
console.log(JSON.stringify({ revision, output, findings, support }, null, 2))
