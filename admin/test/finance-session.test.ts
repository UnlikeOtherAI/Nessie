import { financeMovements } from '../src/components/features/finance/ledger-model'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectReceiptRecord, receiptFieldValues } from '../src/components/features/finance/receipt-record'
import { projectLedgerRecord } from '../src/components/features/finance/ledger-record'
import { projectBusinessRecord } from '../src/components/features/finance/business-record'
import { projectReportRecord } from '../src/components/features/finance/report-record'
import { presentFinanceList, setFinanceSearch } from '../src/components/features/finance/finance-search'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'
import { projectScheduleForm } from '../src/components/features/finance/schedule-form'
import { financeInventory } from '../src/components/features/finance/finance-inventory'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const execute = (session: FinanceSession, screen: string, nodeId: string) => applyFinanceCommand(session,
  { screen, nodeId, actions: nodes(screens[screen]!.content).find(node => node.id === nodeId)?.interaction ?? [] })

test('recurrence ending choices reveal only their applicable field and retain hidden drafts', () => {
  for (const [screen, ends, count, date] of [
    ['schedule_weekly', 'select_2148', 'input_2149', 'input_2150'],
    ['schedule_yearly', 'select_2163', 'input_2164', 'input_2165'],
    ['schedule_custom', 'select_2178', 'input_2179', 'input_2180'],
  ] as const) {
    const session = initial()
    session.fields[`${screen}:${count}`] = '7'
    session.fields[`${screen}:${date}`] = '2027-06-30'
    const projectedIds = () => nodes(projectScheduleForm(screens[screen]!, screen, session).content)
      .map(node => node.id)
    assert.ok(!projectedIds().includes(count))
    assert.ok(!projectedIds().includes(date))
    session.fields[`${screen}:${ends}`] = 'After a number of entries'
    assert.ok(projectedIds().includes(count))
    assert.ok(!projectedIds().includes(date))
    session.fields[`${screen}:${ends}`] = 'On a date'
    assert.ok(!projectedIds().includes(count))
    assert.ok(projectedIds().includes(date))
    assert.equal(session.fields[`${screen}:${count}`], '7')
    assert.equal(session.fields[`${screen}:${date}`], '2027-06-30')
  }
})

test('each template editor contributes the same template guidance as its owning list', () => {
  const mobile = JSON.parse(readFileSync(new URL('mobile.json', data), 'utf8')) as Record<string, MockScreen>
  for (const inventory of [financeInventory(screens), financeInventory(screens, mobile)]) {
    const prefix = inventory.templates ? '' : 'm_'
    const help = nodes(inventory[`${prefix}templates`]!.content).find(node => node.id === 'paragraph_7380')?.props?.text
    assert.ok(typeof help === 'string' && help.includes('Templates do not create entries on a schedule.'))
    for (const [id, paragraph] of Object.entries({ template_edit: 'paragraph_7400',
      template_income: 'paragraph_9751', template_transfer: 'paragraph_9805' })) {
      assert.equal(nodes(inventory[`${prefix}${id}`]!.content).find(node => node.id === paragraph)?.props?.text, help)
    }
  }
})

test('saved receipt corrections share one record across review, list and reviewed editing', () => {
  let session = initial()
  session.fields = { 'receipt_review:input_286': 'Corrected supplier', 'receipt_review:select_294': 'Software' }
  session = execute(session, 'receipt_review', 'button_301').session
  assert.equal(receiptFieldValues('receipt_edit_ready', session).input_375, 'Corrected supplier')
  assert.match(JSON.stringify(projectReceiptRecord(screens.receipts!, 'receipts', session)), /Software/)
  session.fields = { 'receipt_edit_ready:input_375': 'Second correction' }
  session = execute(session, 'receipt_edit_ready', 'button_387').session
  assert.equal(receiptFieldValues('receipt_review', session).input_286, 'Second correction')
})

test('deleting a receipt retires its original doorway and preserves the cash transaction', () => {
  const session = execute(initial(), 'receipt_delete', 'button_393').session
  assert.equal(resolveFinanceDestination('receipt_source', session), 'receipt_deleted')
  assert.equal(resolveFinanceDestination('transaction', session), 'transaction')
  assert.equal(session.state.evidence_linked, false)
})

test('canonical selection and conflict recovery retain the explicit chosen values', () => {
  let session = initial()
  session.fields['duplicate_compare:select_2386'] = 'Email copy'
  session = execute(session, 'duplicate_compare', 'button_477').session
  assert.match(JSON.stringify(projectReceiptRecord(screens.duplicate_confirm!, 'duplicate_confirm', session)),
    /Keep the email copy/)
  session.fields['receipt_conflict:select_437'] = 'Latest value: £126.00'
  session = execute(session, 'receipt_conflict', 'button_438').session
  assert.equal(receiptFieldValues('receipt_review', session).input_293, '126.00')
})

test('saved receipt lines appear on the owning line surface and cancel adds none', () => {
  let session = initial()
  session.fields = { 'receipt_line_new:input_336': 'Shipping', 'receipt_line_new:input_338': '5.00' }
  assert.equal(execute(session, 'receipt_line_new', 'button_343').session.records.receipts.byId.office!.lines.length, 1)
  session = execute(session, 'receipt_line_new', 'button_342').session
  assert.match(JSON.stringify(projectReceiptRecord(screens.receipt_lines!, 'receipt_lines', session)), /Shipping/)
  assert.equal(session.records.receipts.byId.office!.lines.length, 2)
})

test('import confirmation makes all six reviewed records inspectable exactly once', () => {
  const prepared = initial()
  prepared.fields['import_errors:input_1254'] = '2026-11-03'
  let session = execute(prepared, 'import_confirm_corrected', 'button_3247').session
  session = execute(session, 'import_confirm_corrected', 'button_3247').session
  assert.equal(financeMovements(session).filter(row => row.importId).length, 6)
  const list = JSON.stringify(projectLedgerRecord(screens.transactions!, 'transactions', session))
  for (const payee of ['Studio Cleaners', 'Window Care', 'Desk Repairs', 'Printer Supplies',
    'Studio Insurance', 'Unknown payee']) assert.match(list, new RegExp(payee))
})

test('a deleted movement disappears without deleting receipt evidence', () => {
  const session = execute(initial(), 'transaction_delete', 'button_650').session
  assert.equal(resolveFinanceDestination('transaction', session), 'transactions')
  assert.equal(resolveFinanceDestination('receipt_review', session), 'receipt_review')
  const list = projectLedgerRecord(screens.transactions!, 'transactions', session)
  assert.ok(!nodes(list.content).some(node => node.id === 'text_2668'))
})

test('reconciliation completion, reopening and checkbox differences use the same retained decision', () => {
  let session = initial()
  session = execute(session, 'reconcile_difference', 'button_1840').session
  session = execute(session, 'reconcile_ready', 'button_869').session
  assert.equal(resolveFinanceDestination('transaction_edit', session), 'locked_transaction')
  assert.match(JSON.stringify(projectLedgerRecord(screens.statements!, 'statements', session)), /6 matched entries/)
  session = execute(session, 'reconcile_reopen', 'button_903').session
  assert.equal(resolveFinanceDestination('transaction_edit', session), 'transaction_edit')
  session.fields['reconcile_match:checkbox_2646'] = 'false'
  assert.equal(execute(session, 'reconcile_ready', 'button_869').destination, 'reconcile_match')
})

test('schedule pause and repair survive ordinary owning-list routes', () => {
  let session = execute(initial(), 'schedule', 'button_4067').session
  assert.equal(resolveFinanceDestination('schedule', session), 'schedule_paused')
  session = execute(session, 'schedule_resume', 'button_1180').session
  assert.equal(resolveFinanceDestination('schedule', session), 'schedule')
  session = setFinanceSearch(session, 'software_schedule_edit', 'select_1162', 'eur')
  session = execute(session, 'software_schedule_edit', 'button_1172').session
  assert.equal(resolveFinanceDestination('schedule_failed', session), 'software_schedule_fixed')
})

test('paid invoices and supplier payments share their result with client and cash doorways', () => {
  let session = execute(initial(), 'payment_new_013', 'button_2774').session
  session = execute(session, 'payment_review_013', 'button_2929').session
  assert.equal(resolveFinanceDestination('invoice_overdue', session), 'invoice_013_paid')
  assert.match(JSON.stringify(projectBusinessRecord(screens.clients_customer!, 'clients_customer', session)), /Paid/)
  session = execute(session, 'supplier_pay_new', 'button_2064').session
  session = execute(session, 'supplier_pay_new_confirm', 'button_3265').session
  assert.equal(session.records.movements['new-supplier_pay_new-1']?.amount, '-140.00')
  assert.equal(session.records.movements['new-payment_new_013-1']?.amount, '300.00')
})

test('report requests have a send path and the default dated rate resolves its own exclusion', () => {
  let session = initial()
  session.fields['agent_report_request:input_3145'] = 'Vysvětli rozdíl a připoj zdroje.'
  const sent = applyFinanceCommand(session, { screen: 'agent_report_request', nodeId: 'finance-send-report', actions: [] })
  assert.equal(sent.destination, 'agent_received')
  assert.equal(sent.session.state.finance_task, 'Vysvětli rozdíl a připoj zdroje.')
  session = execute(session, 'exchange_rate_edit', 'button_1471').session
  const report = projectReportRecord(screens.report_income!, 'report_income', session)
  assert.match(JSON.stringify(report), /1,173.23/)
  assert.match(JSON.stringify(report), /25.23/)
  assert.doesNotMatch(JSON.stringify(report), /missing-rate/)
})

test('new categories remain reachable without recategorising historical receipts', () => {
  let session = execute(initial(), 'category_new', 'button_3503').session
  assert.match(JSON.stringify(projectReportRecord(screens.categories!, 'categories', session)), /Training/)
  session = execute(session, 'category_archive', 'button_1504').session
  assert.equal(session.records.categories.find(category => category.id === 'office')?.archived, true)
  assert.equal(session.records.receipts.byId.office!.values.category, 'Office supplies')
})

test('search narrows records, shows no-matches and clears without erasing other record state', () => {
  const labels = { empty: 'No matching records', clear: 'Clear search', count: (count: number) => `${count} records` }
  let session = setFinanceSearch(initial(), 'transactions', 'input_559', 'OfficeLab')
  let filtered = presentFinanceList(screens.transactions!, 'transactions', session, screens, labels).screen
  assert.ok(nodes(filtered.content).some(node => node.id === 'text_2668'))
  assert.ok(!nodes(filtered.content).some(node => node.id === 'text_2680'))
  session = setFinanceSearch(session, 'transactions', 'input_559', 'zz-no-existing-record')
  filtered = presentFinanceList(screens.transactions!, 'transactions', session, screens, labels).screen
  assert.match(JSON.stringify(filtered), /No matching records/)
  assert.ok(!nodes(filtered.content).some(node => node.id === 'text_2668'))
})
