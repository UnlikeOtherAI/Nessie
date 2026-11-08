import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import { agentCan, agentFieldValues, withAgent } from '../src/components/features/finance/agent-model'
import { selectedFinanceExport, financeCsvCell, financeExportText,
  updateFinanceExport } from '../src/components/features/finance/agent-export-model'
import { currentAgentReport } from '../src/components/features/finance/agent-record'
import { selectFinanceReportSnapshot } from '../src/components/features/finance/report-model'
import { commitLedgerMovement, financeMovement } from '../src/components/features/finance/ledger-model'
import { getReceipt, putReceipt } from '../src/components/features/finance/receipt-model'
import { selectedReceiptIds } from '../src/components/features/finance/receipt-collections'
import { editReceiptField } from '../src/components/features/finance/receipt-editor'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { selectInvoice, updateBusiness } from '../src/components/features/finance/business-model'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'
import { buildFinanceAnalysis, defaultAnalysis } from '../src/components/features/finance/analysis-model'

const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, epoch: 0,
  menuScreen: 'overview', records: initialFinanceRecords() })
const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const command = (session: FinanceSession, screen: string, id: string, target?: string) => {
  const source = screens[screen]!
  const actions = nodes(projectFinanceRecords(source, screen, session, screens).content)
    .find(node => node.id === id)?.interaction
    ?? nodes(source.content).find(node => node.id === id)?.interaction ?? []
  return applyFinanceCommand(session, { screen, nodeId: id,
    actions: target ? [{ type: 'navigation', targetRoute: target }] : actions })
}
const field = (session: FinanceSession, screen: string, id: string, value: string) =>
  setFinanceSearch(session, screen, id, value)
const enterExport = (session = initial()) => command(session, 'agent_request', 'button_1617', 'agent_export').session
const createExport = (session: FinanceSession) => command(session, 'agent_export', 'button_1675', 'agent_export_running')
const access = (session: FinanceSession, id: string, value: boolean) => {
  session = command(session, 'preferences', 'access-entry', 'agent_access').session
  return command(field(session, 'agent_access', id, String(value)), 'agent_access', 'button_1731', 'preferences').session
}

test('C20-001: ordinary create reaches a retained ready file; replay and retry reuse its identity', async () => {
  let result = createExport(enterExport())
  assert.equal(result.destination, 'agent_export_done')
  const first = selectedFinanceExport(result.session)!
  assert.equal(first.status, 'ready'); assert.ok(first.blob!.size > 0)
  assert.equal(resolveFinanceDestination('agent_export_running', result.session), 'agent_export_done')
  assert.equal(createExport(result.session).session.records.agents.exports[first.id], first)
  result = command(result.session, 'agent_export_failed', 'button_1705', 'agent_export_running')
  assert.equal(selectedFinanceExport(result.session)!.id, first.id)
  assert.equal(await selectedFinanceExport(result.session)!.blob!.text(), await first.blob!.text())
  assert.equal(Object.keys(result.session.records.agents.exports).length, 1)
})
test('C20-002/005: export consumes the selected receipt IDs, corrected values and exact currencies', async () => {
  let session = enterExport()
  session = field(session, 'receipt_bulk', 'collection-select:receipts:eurotrain', 'true')
  session = field(session, 'agent_export', 'select_1671', 'Only my selected receipts')
  session = field(session, 'agent_export', 'input_1672', 'JSON')
  session = createExport(session).session
  const file = selectedFinanceExport(session)!, json = JSON.parse(await file.blob!.text())
  assert.deepEqual(json.receiptIds, ['eurotrain'])
  assert.equal(json.rows[0].values.total, '49.00'); assert.equal(json.rows[0].values.currency, 'EUR — Euro')
  assert.equal(file.filename.endsWith('.json'), true); assert.equal(file.blob!.type, 'application/json')
  const old = getReceipt(session, 'eurotrain')!
  session = putReceipt(session, { ...old, values: { ...old.values, total: '99.00' }, revision: old.revision + 1 })
  assert.equal(JSON.parse(await file.blob!.text()).rows[0].values.total, '49.00')
  assert.ok(Object.isFrozen(file.snapshot))
})
test('C20-009: another file uses the current receipt task without inheriting an earlier report question', () => {
  let session = command(initial(), 'report_income', 'button_1342', 'agent_report_request').session
  session = field(session, 'agent_report_request', 'input_3145', 'Keep this exact dated EUR conversion.')
  session = command(session, 'agent_report_request', 'agent-report-export', 'agent_export').session
  session = createExport(session).session
  const reportFile = selectedFinanceExport(session)!
  assert.equal(reportFile.message, 'Keep this exact dated EUR conversion.')
  session = field(session, 'receipt_bulk', 'collection-select:receipts:eurotrain', 'true')
  session = command(session, 'receipt_bulk', 'ask-entry', 'agent_review').session
  session = command(session, 'agent_review', 'button_1666', 'agent_request').session
  session = command(session, 'agent_request', 'button_1617', 'agent_export').session
  assert.equal(selectedFinanceExport(session), reportFile)
  session = command(session, 'agent_export_done', 'button_1690', 'agent_export').session
  assert.equal(session.records.agents.exportDraft!.origin, 'agent_request')
  session = createExport(session).session
  const receiptFile = selectedFinanceExport(session)!
  assert.equal(receiptFile.message, ''); assert.equal(receiptFile.snapshot.kind, 'receipts')
  assert.deepEqual(receiptFile.snapshot.kind === 'receipts' && receiptFile.snapshot.receiptIds, ['eurotrain'])
  assert.notEqual(receiptFile.id, reportFile.id)
  assert.equal(session.records.agents.exports[reportFile.id], reportFile)
})

test('C20-002: no selection, unsupported formats and forged options stay recoverable without a file', () => {
  let session = enterExport()
  for (const id of ['office', 'harbour', 'eurotrain']) {
    session = field(session, 'receipt_bulk', `collection-select:receipts:${id}`, 'false')
  }
  session = field(session, 'agent_export', 'select_1671', 'Only my selected receipts')
  assert.equal(createExport(session).session.records.agents.error?.key, 'emptySelection')
  for (const format of ['XLSX', 'PDF', 'CSV: reference only', '']) {
    const result = createExport(field(session, 'agent_export', 'input_1672', format))
    assert.equal(result.destination, 'agent_export'); assert.equal(result.session.records.agents.error?.key, 'unsupportedFormat')
    assert.equal(Object.keys(result.session.records.agents.exports).length, 0)
  }
  session = { ...session, records: { ...session.records, collections: { ...session.records.collections,
    selected: { ...session.records.collections.selected, receipts: ['missing-record', 'office'] } } } }
  session = putReceipt(session, { ...getReceipt(session, 'office')!, status: 'Deleted' })
  assert.deepEqual(selectedReceiptIds(session), [])
  assert.equal(createExport(session).session.records.agents.error?.key, 'emptySelection')
})
test('C20-002/003: CSV is genuine escaped CSV, formula-safe text and typed negative numeric amounts', async () => {
  assert.equal(financeCsvCell('=SUM(1,2)'), '"\'=SUM(1,2)"')
  for (const name of ['+cmd', '-cmd', '@cmd', ' \t=cmd', '\tcmd', '\ncmd']) assert.ok(financeCsvCell(name).startsWith('"\''))
  assert.equal(financeCsvCell('-120.00', true), '"-120.00"')
  assert.equal(financeCsvCell('a,"b"\nc'), '"a,""b""\nc"')
  let session = enterExport()
  const receipt = getReceipt(session, 'harbour')!
  session = putReceipt(session, { ...receipt, values: { ...receipt.values, supplier: '=1+1', reference: '@bad' } })
  const file = selectedFinanceExport(createExport(session).session)!
  assert.equal(file.filename.endsWith('.csv'), true); assert.match(file.blob!.type, /^text\/csv/)
  const text = await file.blob!.text()
  assert.match(text, /'\=1\+1/); assert.match(text, /'@bad/); assert.match(text, /"24.60","GBP"/)
  assert.doesNotMatch(text, /xlsx|PK\u0003/)
})
test('C20-002/008: report exports consume canonical cash, query, dated rates, exclusions and frozen revisions', async () => {
  let session = initial()
  session = commitLedgerMovement(session, { ...financeMovement(session, 'office')!, amount: '-125.00' })
  session.records.rates = [{ from: 'EUR', to: 'GBP', date: '2026-11-02', rate: '0.90', source: 'Reviewed source' }]
  const report = selectFinanceReportSnapshot(session)
  session.records.reports.current = report
  session = command(session, 'report_income', 'button_1342', 'agent_report_request').session
  session = command(session, 'agent_report_request', 'agent-report-export', 'agent_export').session
  session = field(session, 'agent_export', 'input_1672', 'JSON')
  const file = selectedFinanceExport(createExport(session).session)!
  const result = JSON.parse(await file.blob!.text()).report
  assert.deepEqual(result, report)
  assert.equal(result.sources.find(row => row.movementId === 'eur-cloud')!.conversion!.rate, '0.90')
  assert.equal(result.sourceMovementIds.includes('rent'), true)
  assert.equal(result.sourceMovementIds.filter((id: string) => id === 'oak014').length, 1)
  assert.equal(result.sourceMovementIds.includes('power-original'), true)
  assert.match(financeExportText({ ...file, format: 'CSV' }), /"report".*transaction-date-cash/)
})
test('C20-004: saved grants gate commands and direct projections; Back discards only the access draft', () => {
  let session = access(initial(), 'checkbox_1729', false)
  assert.equal(agentCan(session, 'files'), false)
  assert.equal(createExport(enterExport(session)).destination, 'agent_denied')
  const view = JSON.stringify(projectFinanceRecords(screens.agent_file!, 'agent_file', session, screens))
  assert.doesNotMatch(view, /Harbour|OL-1082/)
  session = command(session, 'preferences', 'access-entry', 'agent_access').session
  session = field(session, 'agent_access', 'checkbox_1729', 'true')
  session = command(session, 'agent_access', 'button_8393', 'preferences').session
  assert.equal(agentCan(session, 'files'), false)
  session = access(session, 'checkbox_1729', true)
  assert.equal(createExport(enterExport(session)).destination, 'agent_export_done')
})
test('C20-004: record reads and original attachment choices gate the authored task without changing account access', () => {
  let session = access(initial(), 'checkbox_1726', false)
  assert.equal(resolveFinanceDestination('agent_request', session), 'agent_denied')
  session = field(session, 'agent_personal', 'textarea_2507', '¿Me ayudas con esto?')
  assert.equal(command(session, 'agent_personal', 'button_2508', 'agent_received').destination, 'agent_received')
  session = access(initial(), 'checkbox_1730', true)
  session = access(session, 'checkbox_1728', false)
  assert.equal(resolveFinanceDestination('agent_xero', session), 'agent_denied')
  assert.equal(command(session, 'agent_xero', 'button_2517', 'receipt_xero_sent').destination, 'agent_denied')
  assert.deepEqual(session.records.movements, initial().records.movements)
})
test('C20-004/009: access title, draft, saved choices and conversation return stay with PA', () => {
  let session = withAgent(initial(), { actor: 'Personal assistant' })
  session = command(session, 'preferences', 'access-entry', 'agent_access').session
  const title = nodes(projectFinanceRecords(screens.agent_access!, 'agent_access', session, screens).content)
    .find(node => node.component === 'heading' && node.props?.level === 1)!
  assert.equal((title.props!.textValues as { actor: string }).actor, 'Personal assistant')
  session = field(session, 'agent_access', 'checkbox_1729', 'false')
  session = command(session, 'agent_access', 'button_1731', 'preferences').session
  session = command(session, 'preferences', 'access-entry', 'agent_access').session
  const result = command(session, 'agent_access', 'button_1732', 'agent_request')
  assert.equal(result.destination, 'agent_personal')
  assert.equal(agentCan(result.session, 'files', 'CFO'), true)
  assert.equal(agentCan(result.session, 'files', 'Personal assistant'), false)
})
test('C20-008: a new current-report file task captures its new query instead of reopening another result', () => {
  let session = createExport(enterExport()).session
  const original = selectedFinanceExport(session)!
  session = field(session, 'reports', 'input_1301', '2026-10-01')
  session = field(session, 'reports', 'input_1302', '2026-10-31')
  session = command(session, 'reports', 'button_1331', 'agent_export').session
  assert.equal(resolveFinanceDestination('agent_export', session), 'agent_export')
  session = createExport(session).session
  const current = selectedFinanceExport(session)!
  assert.notEqual(current.id, original.id)
  assert.equal(current.snapshot.kind, 'report')
  if (current.snapshot.kind === 'report') assert.equal(current.snapshot.report.scope.from, '2026-10-01')
  assert.equal(original.snapshot.kind, 'receipts')
})
test('C20-002: narrowed report preview and bytes contain the same explicit source-reference columns', async () => {
  let session = command(initial(), 'reports', 'button_1331', 'agent_export').session
  session = field(session, 'agent_export', 'agent-export-columns', 'Reference only')
  session = createExport(session).session
  const file = selectedFinanceExport(session)!
  const table = nodes(projectFinanceRecords(screens.agent_file!, 'agent_file', session, screens).content)
    .find(node => node.id === 'table_2399')!
  assert.equal((table.props!.columns as unknown[]).length, 1)
  const csv = (await file.blob!.text()).trim().split('\r\n')
  assert.equal(csv[0], '"sourceId"')
  if (file.snapshot.kind === 'report') assert.deepEqual(csv.slice(1),
    file.snapshot.report.sourceMovementIds.map(id => `"${id}"`))
})
test('C20-009: chart and credit handoffs keep their current definitions and reviewed amount/reason', () => {
  let session = initial()
  session.records.reports.analyses.travel = buildFinanceAnalysis(session,
    { ...defaultAnalysis(), name: 'Reviewed October', from: '2026-10-01', to: '2026-10-31', series: 'Tag' }, 'travel')
  session = command(session, 'agent_request', 'button_1618', 'agent_chart').session
  let projected = projectFinanceRecords(screens.agent_chart!, 'agent_chart', session, screens)
  assert.equal(nodes(projected.content).find(node => node.id === 'paragraph_1708')!.props!.text, 'Reviewed October')
  session = command(session, 'agent_chart', 'button_1711', 'agent_request').session
  assert.equal(session.records.agents.conversations.CFO.context.analysis!.definition.series, 'Tag')
  session = field(session, 'invoice_credit', 'input_1023', '125.00')
  session = field(session, 'invoice_credit', 'input_1024', 'Částečně zrušeno')
  session = command(session, 'invoice_credit', 'button_1027', 'agent_credit').session
  projected = projectFinanceRecords(screens.agent_credit!, 'agent_credit', session, screens)
  assert.match(String(nodes(projected.content).find(node => node.id === 'paragraph_1903')!.props!.text), /£125.00/)
  session = command(session, 'agent_credit', 'button_1905', 'agent_request').session
  const context = session.records.agents.conversations.CFO.context
  assert.equal(context.invoice!.id, 'inv014'); assert.equal(context.credit!.amount, 12500)
  assert.equal(context.credit!.reason, 'Částečně zrušeno'); assert.equal(context.credit!.paid, 45000)
})
test('C20-009: a PA request carrying a report returns to PA, with no CFO recovery handoff', () => {
  let session = command(initial(), 'report_income', 'button_1342', 'agent_report_request').session
  session = command(session, 'agent_report_request', 'composer', 'agent_request').session
  session = field(session, 'agent_request', 'textarea_1615', 'Keep my report context')
  session = command(session, 'agent_request', 'button_2505', 'agent_picker').session
  session = command(session, 'agent_picker', 'section_2503', 'agent_personal').session
  session = command(session, 'agent_personal', 'button_2508', 'agent_received').session
  assert.equal(command(session, 'agent_received', 'button_3136', 'agent_report_request').destination, 'agent_personal')
})
test('C20-005/006: category approval uses exact selection, current revision, draft and deleted-record fences', () => {
  let session = initial()
  const office = getReceipt(session, 'office')!
  session = putReceipt(session, { ...office, values: { ...office.values, category: 'Travel' }, revision: 3 })
  for (const id of ['office', 'eurotrain']) {
    session = field(session, 'receipt_bulk', `collection-select:receipts:${id}`, 'true')
  }
  session = command(session, 'receipt_bulk', 'button_546', 'agent_review').session
  assert.deepEqual(session.records.agents.review!.receiptIds, ['office', 'eurotrain'])
  session = command(session, 'agent_review', 'button_1659', 'agent_result').session
  assert.equal(getReceipt(session, 'office')!.values.category, 'Office supplies')
  assert.equal(getReceipt(session, 'office')!.status, 'Needs review')
  assert.equal(session.records.agents.review!.rows.find(row => row.receiptId === 'eurotrain')!.outcome, 'conflict')
  const receipt = getReceipt(session, 'office')!
  assert.equal(command(session, 'agent_review', 'button_1659', 'agent_result').session.records.receipts.byId.office, receipt)
  assert.equal(resolveFinanceDestination('agent_review', session), 'agent_result')
  session = command(session, 'receipt_bulk', 'button_546', 'agent_review').session
  session = putReceipt(session, { ...receipt, revision: receipt.revision + 1 })
  session = command(session, 'agent_review', 'button_1659', 'agent_result').session
  assert.equal(session.records.agents.review!.rows[0]!.outcome, 'conflict')
  session = command(session, 'receipt_bulk', 'button_546', 'agent_review').session
  session = putReceipt(session, { ...getReceipt(session, 'office')!, status: 'Deleted' })
  session = command(session, 'agent_review', 'button_1659', 'agent_result').session
  assert.equal(session.records.agents.review!.rows[0]!.outcome, 'retired')
})
test('C20-006: queue review excludes Ready, unresolved duplicate and nonreviewable sources; cancel changes nothing', () => {
  let session = initial(), before = session.records.receipts.byId
  session = command(session, 'review_queue', 'button_205', 'agent_review_queue').session
  assert.deepEqual(session.records.agents.review!.receiptIds, ['office', 'eurotrain', 'tokyo', 'kuwait', 'internet'])
  assert.equal(command(session, 'agent_review_queue', 'button_1661', 'review_queue').session.records.receipts.byId, before)
  session = editReceiptField(session, 'receipt_review', 'select_294', 'Travel')!
  session = command(session, 'agent_review_queue', 'button_1659', 'agent_result').session
  assert.equal(session.records.agents.review!.rows[0]!.outcome, 'draft')
})
test('C20-007: approval retains exact Unicode edits, subject, actor and immutable invoice variant once', () => {
  let session = initial(), invoice = selectInvoice(session, 'inv015')
  session = updateBusiness(session, { invoices: { ...session.records.business.invoices, inv015: { ...invoice, status: 'issued' } } })
  session = command(session, 'invoice_issued', 'button_974', 'agent_send').session
  const text = '  Čau, Rechnung – ¿todo bien?\n<script>no HTML</script>  '
  session = field(session, 'agent_send', 'input_1715', text)
  session = command(session, 'agent_send', 'button_1717', 'agent_sent').session
  const delivery = session.records.business.deliveries['inv015-send']!
  assert.equal(delivery.message, text); assert.equal(delivery.localOnly, true)
  assert.equal(delivery.invoice!.lines.length, 2); assert.equal(delivery.amount, 60000)
  assert.ok(Object.isFrozen(delivery.invoice!.lines))
  assert.equal(command(session, 'agent_send', 'button_1717', 'agent_sent').session.records.business.deliveries['inv015-send'], delivery)
  assert.equal(resolveFinanceDestination('agent_send', session), 'agent_sent')
  session = field(session, 'agent_reminder', 'input_2459', '  Upomínka  ')
  session = command(session, 'agent_reminder', 'button_2462', 'reminder_sent').session
  const reminder = session.records.business.deliveries['inv013-reminder']!
  assert.equal(reminder.subject, '  Upomínka  '); assert.match(reminder.message, /2026-10-30/)
})
test('C20-004/007: reminder readback respects saved read access and another actor cannot approve a review', () => {
  let session = command(initial(), 'invoice_overdue', 'reminder-entry', 'agent_reminder').session
  const review = session.records.agents.messageReviews.inv013!
  const switched = withAgent(session, { actor: 'Personal assistant' })
  const refused = command(switched, 'agent_reminder', 'button_2462', 'reminder_sent')
  assert.equal(refused.destination, 'agent_reminder')
  assert.equal(refused.session.records.agents.error!.key, 'sourceChanged')
  assert.equal(refused.session.records.agents.messageReviews.inv013, review)
  assert.equal(Object.keys(refused.session.records.business.deliveries).length, 0)
  session = command(session, 'agent_reminder', 'button_2462', 'reminder_sent').session
  session = access(session, 'checkbox_1726', false)
  assert.equal(resolveFinanceDestination('reminder_sent', session), 'agent_denied')
  assert.doesNotMatch(JSON.stringify(projectFinanceRecords(screens.reminder_sent!, 'reminder_sent', session, screens)),
    /accounts@oak.example|Invoice INV-013 for/)
})

test('C20-008/04-001: report question retains its current query and return owner; blank questions cannot reuse prior text', () => {
  let session = command(initial(), 'report_income', 'button_1342', 'agent_report_request').session
  const report = currentAgentReport(session)
  session = field(session, 'agent_report_request', 'input_3145', 'Vysvětli to, pls?')
  session = command(session, 'agent_report_request', 'finance-send-report', 'agent_received').session
  const request = session.records.agents.requests[session.records.agents.selectedRequestId!]!
  assert.equal(request.message, 'Vysvětli to, pls?'); assert.deepEqual(request.context.report, report)
  assert.equal(command(session, 'agent_received', 'button_3136', 'agent_request').destination, 'agent_report_request')
  session = field(session, 'agent_report_request', 'input_3145', ' ')
  assert.equal(command(session, 'agent_report_request', 'finance-send-report', 'agent_received').destination, 'agent_report_request')
  assert.equal(Object.keys(session.records.agents.requests).length, 1)
})
test('C20-009: picker cancel preserves PA and draft, deliberate choice transfers context, empty Send never replays', () => {
  let session = withAgent(initial(), { actor: 'Personal assistant' })
  session = field(session, 'agent_personal', 'textarea_2507', 'Nech ty doklady jak sou!')
  session = command(session, 'agent_personal', 'button_2509', 'agent_picker').session
  let result = command(session, 'agent_picker', 'button_10419', 'agent_request')
  assert.equal(result.destination, 'agent_personal'); assert.equal(result.session.records.agents.actor, 'Personal assistant')
  session = result.session
  assert.equal(agentFieldValues(session, 'agent_personal').textarea_2507, 'Nech ty doklady jak sou!')
  result = command(session, 'agent_personal', 'button_2508', 'agent_received'); session = result.session
  const request = session.records.agents.requests[session.records.agents.selectedRequestId!]!
  assert.equal(request.actor, 'Personal assistant')
  session = field(session, 'agent_personal', 'textarea_2507', '')
  assert.equal(command(session, 'agent_personal', 'button_2508', 'agent_received').destination, 'agent_personal')
  assert.equal(Object.keys(session.records.agents.requests).length, 1)
})
test('C20-009: files and access choices belong to their actor and explicit tasks never parse natural language', () => {
  let session = createExport(enterExport()).session
  session = withAgent(session, { actor: 'Personal assistant' })
  assert.equal(selectedFinanceExport(session), undefined)
  session = access(session, 'checkbox_1729', false)
  assert.equal(agentCan(session, 'files', 'CFO'), true)
  assert.equal(agentCan(session, 'files', 'Personal assistant'), false)
  session = field(session, 'agent_personal', 'textarea_2507', 'export CSV send xero delete všechno NOW')
  session = command(session, 'agent_personal', 'button_2508', 'agent_received').session
  assert.equal(Object.keys(session.records.agents.exports).length, 1)
  assert.equal(session.records.agents.review, undefined)
  assert.equal(Object.keys(session.records.business.deliveries).length, 0)
})
test('C20-010: local Xero readback has current reviewed values, source/connection and one retained request', () => {
  let session = access(initial(), 'checkbox_1730', true)
  const receipt = getReceipt(session, 'office')!
  session = putReceipt(session, { ...receipt, status: 'Ready', revision: 4,
    values: { ...receipt.values, net: '105.00', tax: '21.00', total: '126.00' } })
  session = command(session, 'receipt_ready_linked', 'button_2512', 'agent_xero').session
  session = command(session, 'agent_xero', 'button_10452', 'xero_delivery_uncertain').session
  const first = getReceipt(session, 'office')!.delivery!
  assert.equal(first.status, 'uncertain'); assert.equal(first.values.total, '126.00')
  assert.equal(first.sourceId, 'office-original'); assert.equal(first.connectionId, 'northstar-xero')
  session = command(session, 'xero_delivery_uncertain', 'button_3165', 'receipt_xero_sent').session
  const complete = getReceipt(session, 'office')!.delivery!
  assert.equal(complete.id, first.id); assert.equal(complete.localOnly, true)
  assert.equal(command(session, 'agent_xero', 'button_2517', 'receipt_xero_sent').session.records.receipts.byId.office!.delivery, complete)
  assert.deepEqual(session.records.movements, initial().records.movements)
})
test('C20-010: changed/deleted sources need a new review; local failed/reconnect keeps the reviewed request', () => {
  let session = access(initial(), 'checkbox_1730', true), receipt = getReceipt(session, 'office')!
  session = putReceipt(session, { ...receipt, status: 'Ready' })
  session = command(session, 'receipt_ready_linked', 'button_2512', 'agent_xero').session
  receipt = getReceipt(session, 'office')!
  session = putReceipt(session, { ...receipt, revision: receipt.revision + 1 })
  assert.equal(command(session, 'agent_xero', 'button_2517', 'receipt_xero_sent').destination, 'agent_xero')
  session = command(session, 'agent_xero', 'agent-xero-review-again', 'agent_xero').session
  session = command(session, 'agent_xero', 'button_10453', 'xero_delivery_failed').session
  const retained = getReceipt(session, 'office')!.delivery!
  session = command(session, 'xero_delivery_failed', 'button_3182', 'xero_draft_reconnect').session
  session = command(session, 'xero_draft_reconnect', 'button_3184', 'agent_xero').session
  assert.equal(getReceipt(session, 'office')!.delivery!.id, retained.id)
  assert.equal(getReceipt(session, 'office')!.delivery!.connectionReviewed, true)
  session = command(session, 'agent_xero', 'button_2517', 'receipt_xero_sent').session
  assert.equal(getReceipt(session, 'office')!.delivery!.id, retained.id)
  const old = selectedFinanceExport(createExport(enterExport()).session)!
  assert.equal(selectedFinanceExport(updateFinanceExport(initial(), old))?.id, old.id)
})
