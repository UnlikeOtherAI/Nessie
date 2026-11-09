import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financeMovement, accountBalanceMinor } from '../src/components/features/finance/ledger-model'
import { ledgerAccountFromOption } from '../src/components/features/finance/ledger-transactions'
import { applyFinanceTemplate } from '../src/components/features/finance/template-record'
import { captureAccountantHandoff } from '../src/components/features/finance/accountant-handoff'
import { selectFinanceReportScope } from '../src/components/features/finance/settings-model'
import { selectFinanceReportSnapshot } from '../src/components/features/finance/report-model'
import { captureFinanceExport, selectedFinanceExport } from '../src/components/features/finance/agent-export-model'
import { withAgent, defaultExportDraft } from '../src/components/features/finance/agent-model'
import { documentReferenceClash } from '../src/components/features/finance/document-reference'
import { invoiceReferenceClash, updateBusiness } from '../src/components/features/finance/business-model'
import { prepareCreditDocument, commitCreditDocument, nextCreditReference } from '../src/components/features/finance/credit-documents'
import { setBusinessField } from '../src/components/features/finance/business-record'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const nodes = (session: FinanceSession, screen: string) => flatten(
  projectFinanceRecords(screens[screen]!, screen, session, screens).content)
const click = (session: FinanceSession, screen: string, nodeId: string) => {
  const node = nodes(session, screen).find(row => row.id === nodeId)
  assert.ok(node, `${screen}/${nodeId}`)
  return applyFinanceCommand(session, { screen, nodeId, actions: node.interaction ?? [] })
}
const fill = (session: FinanceSession, screen: string, values: Record<string, string>) => {
  for (const [id, value] of Object.entries(values)) session = setBusinessField(session, screen, id, value)
    ?? setFinanceSearch(session, screen, id, value)
  return session
}

test('payment review and posting retain a same-name account ID and reject ambiguous legacy labels', () => {
  let s = initial()
  s.records.ledger.accounts.second = { ...s.records.ledger.accounts.reserve!, id: 'second' }
  const options = nodes(s, 'payment_new_013').find(row => row.id === 'select_2772')!.props!.options as
    { value: string; label: string }[]
  assert.equal(options.find(row => row.value === 'second')!.label, 'Reserve bank · GBP · #2')
  s = { ...s, fields: { 'payment_new_013:select_2772': 'Reserve bank · GBP',
    'payment_new_013:input_2770': '123.45', 'payment_new_013:input_2771': '2026-11-08' } }
  assert.equal(click(s, 'payment_new_013', 'button_2774').session.records.business.error, 'account')
  s = { ...s, fields: { ...s.fields, 'payment_new_013:select_2772': 'second' } }
  s = click(s, 'payment_new_013', 'button_2774').session
  assert.equal(s.records.business.settlement?.accountId, 'second')
  assert.match(JSON.stringify(nodes(s, 'payment_review_013')), /Reserve bank · GBP · #2/)
  s = click(s, 'payment_review_013', 'button_2929').session
  assert.equal(financeMovement(s, 'new-payment_new_013-1')!.accountId, 'second')
  assert.equal(accountBalanceMinor(s, 'second'), 12345)
  assert.equal(accountBalanceMinor(s, 'reserve'), 0)
  assert.match(JSON.stringify(nodes(s, 'invoice_013_paid')), /Reserve bank · GBP · #2/)
  s.records.business.invoices.inv013.currency = 'EUR'
  const euroOptions = nodes(s, 'payment_new_013').find(row => row.id === 'select_2772')!.props!.options as
    { value: string; label: string }[]
  assert.deepEqual(euroOptions.map(row => row.value), ['eur'])
})

test('duplicate account labels retain the chosen ID for new cash, edits and transfers', () => {
  let s = initial()
  s.records.ledger.accounts.second = { ...s.records.ledger.accounts.reserve!, id: 'second' }
  const options = nodes(s, 'transaction_new').find(row => row.id === 'select_619')!.props!.options as
    { value: string; label: string }[]
  assert.notEqual(options.find(row => row.value === 'second')!.label, options.find(row => row.value === 'reserve')!.label)
  assert.equal(ledgerAccountFromOption(s, 'Reserve bank · GBP'), undefined)
  s = fill(s, 'transaction_new', { select_619: 'second', input_618: 'Chosen reserve', input_621: '10.00',
    input_622: '2026-11-08' })
  s = click(s, 'transaction_new', 'button_634').session
  assert.equal(financeMovement(s, s.records.ledger.selectedMovementId)!.accountId, 'second')
  assert.match(JSON.stringify(nodes(s, 'transaction')), /Reserve bank · GBP · #2/)
  assert.equal(accountBalanceMinor(s, 'second'), -1000)
  assert.equal(accountBalanceMinor(s, 'reserve'), 0)
  s = fill(s, 'transaction_edit', { select_642: 'reserve' })
  s = click(s, 'transaction_edit', 'button_645').session
  assert.equal(financeMovement(s, s.records.ledger.selectedMovementId)!.accountId, 'reserve')
  s = fill(s, 'transfer_new', { select_677: 'reserve', select_678: 'second', input_680: '20.00',
    input_681: '20.00', input_683: '0.00', input_684: '2026-11-08' })
  s = click(s, 'transfer_new', 'button_687').session
  s = click(s, 'transfer_confirm', 'button_690').session
  const transfer = s.records.ledger.transfers[s.records.ledger.selectedTransferId!]!
  assert.equal(transfer.toId, 'second'); assert.equal(transfer.fromId, 'reserve')
  assert.match(JSON.stringify(nodes(s, 'transfer_confirm')), /Reserve bank · GBP · #2/)
})

test('a transfer template carries its explicit destination through both transaction and missed-entry origins', () => {
  const record = { ...initial().records.settings.templates.topup!, destinationId: 'reserve', amount: '100.00' }
  let s = applyFinanceTemplate(initial(), record, { screen: 'transaction_new' }).session
  s = fill(s, 'transaction_new', { input_622: '2026-11-08' })
  const result = click(s, 'transaction_new', 'button_634')
  assert.equal(result.destination, 'transfer_new')
  assert.equal(result.session.records.ledger.transferReview!.toId, 'reserve')
  assert.deepEqual(nodes(result.session, 'transfer_new').find(row => row.id === 'paragraph_686')!.props!.textValues,
    { fee: '£0.00' })
  const missed = applyFinanceTemplate(initial(), record, { screen: 'software_missed_entry', scheduleId: 'software' }).session
  assert.equal(missed.records.settings.occurrenceEditor!.values.destination, 'reserve')
})

test('archive commits schedule replacement atomically and rejects an invalid replacement without touching history', () => {
  let s = initial(), before = structuredClone(s.records.movements)
  s = fill(s, 'account_archive_replace', { select_2306: 'eur' })
  const invalid = click(s, 'account_archive_confirm', 'button_2310')
  assert.equal(invalid.destination, 'account_archive_confirm')
  assert.equal(invalid.session.records.ledger.accounts.main!.archived, false)
  assert.equal(invalid.session.records.settings.schedules.rent!.accountId, 'main')
  s = fill(invalid.session, 'account_archive_replace', { select_2306: 'reserve' })
  s = click(s, 'account_archive_confirm', 'button_2310').session
  assert.equal(s.records.ledger.accounts.main!.archived, true)
  assert.equal(s.records.settings.schedules.rent!.accountId, 'reserve')
  assert.equal(s.records.settings.schedules.weekly!.accountId, 'reserve')
  assert.deepEqual(s.records.ledger.accounts.main!.archiveScheduleIds, ['rent', 'weekly'])
  s.records.settings.schedules.rent!.accountId = 'eur'
  const archive = nodes(s, 'account_archived_done').find(row => row.id === 'paragraph_2314-rent')!
  assert.deepEqual(archive.props!.textValues,
    { schedule: s.records.settings.schedules.rent!.name, account: 'Euro account · EUR' })
  assert.deepEqual(s.records.movements, before)
  assert.deepEqual(s.records.settings.schedules.rent!.occurrences,
    initial().records.settings.schedules.rent!.occurrences)
})

test('report period changes reach JSON and CSV exports while old files remain frozen', async () => {
  for (const format of ['JSON', 'CSV']) {
    let s = initial()
    s.records.reports.current = selectFinanceReportSnapshot(s)
    s = fill(s, 'reports', { input_1301: '2026-12-01', input_1302: '2026-12-31' })
    // These are the owning report's ordinary export action and field writers.
    const exportNode = nodes(s, 'reports').find(row => row.interaction?.some(action => action.targetRoute === 'agent_export'))!
    s = click(s, 'reports', exportNode.id).session
    assert.equal(s.records.agents.exportDraft!.report!.scope.from, '2026-12-01')
    s = fill(s, 'agent_export', { select_1671: 'Accountant handoff', input_1672: format })
    s = click(s, 'agent_export', 'button_1675').session
    const file = selectedFinanceExport(s)!, bytes = await file.blob!.text()
    assert.match(bytes, /2026-12-01/); assert.match(bytes, /2026-12-31/)
    s = fill(s, 'reports', { input_1301: '2027-01-01' })
    assert.equal(await file.blob!.text(), bytes)
  }
})

test('handoff closes supplier obligations, original receipts, accounts and every balance source without stale receipt joins', () => {
  const s = initial(), scope = { ...selectFinanceReportScope(s), from: '2026-12-01', to: '2026-12-31' }
  s.records.receipts.byId.office!.movementId = undefined
  const data = captureAccountantHandoff(s, scope)
  assert.equal(data.supplierObligations.find(row => row.id === 'sp224')!.totalMinor, 24000)
  assert.equal(data.supplierObligations.find(row => row.id === 'cn1082')!.originalReceiptId, 'office')
  assert.ok(data.suppliers.some(row => row.id === 'power'))
  for (const row of data.report.balances) {
    assert.ok(data.accounts.some(account => account.id === row.accountId))
    for (const source of row.movements) assert.ok(data.movements.some(movement => movement.id === source.movementId))
  }
  const report = selectFinanceReportSnapshot(s)
  assert.deepEqual(report.sources.find(row => row.movementId === 'office')!.receiptIds, [])
  assert.equal(data.movements.find(row => row.id === 'office')!.evidenceId, undefined)
  assert.equal(financeMovement(s, 'office')!.evidenceId, 'office', 'cash record retained')
})

test('reference admission is symmetric and both candidate writers skip occupied references', () => {
  let s = initial()
  const draft = prepareCreditDocument(s, s.records.business.invoices.inv014, 1000, 'Agreed allowance')
  draft.document.reference = 'INV-016'
  s = commitCreditDocument(s, draft)
  assert.equal(invoiceReferenceClash(s, { ...s.records.business.invoices.inv015, reference: ' inv-016 ' }), true)
  s = click(s, 'invoices', 'button_6764').session
  assert.notEqual(s.records.business.invoiceEditors[s.records.business.selectedInvoiceId as `inv${string}`]!.draft.reference, 'INV-016')
  s = updateBusiness(s, { invoices: { ...s.records.business.invoices,
    inv015: { ...s.records.business.invoices.inv015, reference: 'CN-002' } } })
  assert.equal(documentReferenceClash(s, ' cn-002 '), true)
  assert.equal(nextCreditReference(s), 'CN-003')
})

test('a receipt credit keeps its negative meaning in the readable preview and typed downloaded record', () => {
  let s = initial()
  s.records.receipts.byId.harbour!.values.type = 'Credit note'
  s = captureFinanceExport(withAgent(s, { exportDraft: { ...defaultExportDraft(), format: 'JSON' } })).session
  const projected = nodes(s, 'agent_file')
  const table = projected.find(row => row.id === 'table_2399')!
  assert.match(JSON.stringify(table.props!.rows), /-24.60/)
  assert.equal((table.props!.columns as unknown[]).length, 5)
  assert.equal(projected.some(row => row.id.startsWith('agent-file-row-')), false)
  assert.match(JSON.stringify(projected.find(row => row.id === 'agent-file-facts')!.props!.rows), /KB| B/)
  const snapshot = selectedFinanceExport(s)!.snapshot
  assert.equal(snapshot.kind, 'receipts')
  if (snapshot.kind === 'receipts') {
    assert.equal(snapshot.rows[0]!.documentSign, -1)
    assert.equal(snapshot.rows[0]!.values.total, '24.60')
  }
})

test('an evidence detour keeps the transaction edit draft until the person explicitly cancels it', () => {
  let s = click(initial(), 'transaction', 'button_612').session
  s = fill(s, 'transaction_edit', { input_643: 'Keep through evidence', input_638: '123.45' })
  const cash = structuredClone(s.records.movements)
  const manage = nodes(s, 'transaction_edit').find(row => row.props?.label === 'Manage receipt evidence')!
  s = click(s, 'transaction_edit', manage.id).session
  const back = nodes(s, 'transaction_evidence').find(row => row.props?.label === 'Return to transaction')!
  s = click(s, 'transaction_evidence', back.id).session
  assert.equal(s.fields['transaction_edit:input_643'], 'Keep through evidence')
  assert.equal(s.fields['transaction_edit:input_638'], '123.45')
  assert.deepEqual(s.records.movements, cash)
  s = click(s, 'transaction_edit', 'button_646').session
  s = click(s, 'transaction', 'button_612').session
  assert.equal(s.fields['transaction_edit:input_643'], undefined)
  assert.deepEqual(s.records.movements, cash)
})
