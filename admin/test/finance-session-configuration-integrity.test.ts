import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import { financeMovement, financeMovements } from '../src/components/features/finance/ledger-model'
import { selectFinanceReportSnapshot } from '../src/components/features/finance/report-model'
import { selectFinanceReportScope } from '../src/components/features/finance/settings-model'
import { settingsFieldValues } from '../src/components/features/finance/settings-runtime'
import { convertReportMinor } from '../src/components/features/finance/reporting-configuration'
import { sharedFinanceFieldErrors } from '../src/components/features/finance/finance-field-errors'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const fresh = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const view = (session: FinanceSession, id: string) => projectFinanceRecords(screens[id]!, id, session)
const act = (session: FinanceSession, screen: string, nodeId: string, destination?: string) => {
  const node = flatten(view(session, screen).content).find(item => item.id === nodeId)
  return applyFinanceCommand(session, { screen, nodeId,
    actions: destination ? [{ type: 'navigation', targetRoute: destination }] : node?.interaction ?? [] })
}
const edit = (session: FinanceSession, screen: string, fields: Record<string, string>) => Object.entries(fields)
  .reduce((current, [id, value]) => setFinanceSearch(current, screen, id, value), session)
const options = (session: FinanceSession, screen: string, id: string) =>
  flatten(view(session, screen).content).find(item => item.id === id)?.props?.options
const income = (session: FinanceSession, category: string) => act(edit(session, 'transaction_new', {
  select_617: 'Income', select_624: category, input_618: 'Interest payer', input_621: '17.29',
}), 'transaction_new', 'button_634')

test('configured Income category is the same ID in picker, validation and immutable cash readback', () => {
  let session = act(fresh(), 'categories', 'button_1494').session
  session = edit(session, 'category_new', { input_3500: 'Interest', select_3501: 'Income' })
  session = act(session, 'category_new', 'button_3503').session
  assert.deepEqual(options(edit(session, 'transaction_new', { select_617: 'Income' }),
    'transaction_new', 'select_624'), [{ value: 'income', label: 'Client income' },
    { value: 'other-income', label: 'Other income' }, { value: 'category-1', label: 'Interest' }])
  const result = income(session, 'category-1')
  assert.equal(result.destination, 'transaction')
  const movement = financeMovement(result.session, result.session.records.ledger.selectedMovementId)!
  assert.equal(movement.categoryId, 'category-1'); assert.equal(movement.category, 'Interest')
  assert.equal(movement.amount, '17.29')
  const report = selectFinanceReportSnapshot(result.session)
  assert.ok(report.sources.some(source => source.movementId === movement.id && source.convertedMinor === 1729))
  session = act(result.session, 'categories', 'finance-category-open-category-1', 'category_edit').session
  session = act(edit(session, 'category_edit', { input_1495: 'Bank interest' }), 'category_edit', 'button_1498').session
  assert.equal(financeMovement(session, movement.id)!.category, 'Interest')
  assert.equal(income(session, 'category-1').session.records.movements[movement.id]!.category, 'Interest')
  assert.equal(report.sources.find(source => source.movementId === movement.id)!.allocations[0]!.category, 'Interest')
})

test('Other income succeeds; wrong-kind and missing categories fail without posting cash', () => {
  assert.equal(income(fresh(), 'other-income').destination, 'transaction')
  for (const id of ['office', 'missing-category']) {
    const session = fresh(), count = financeMovements(session).length
    const result = income(session, id)
    assert.equal(result.destination, 'transaction_new')
    assert.equal(financeMovements(result.session).length, count)
  }
})

test('archived Income category uses its explicit replacement for new use and preserves old cash', () => {
  let session = income(fresh(), 'income').session
  const id = session.records.ledger.selectedMovementId
  session = act(session, 'categories', 'finance-category-open-income', 'category_edit').session
  session = act(session, 'category_edit', 'button_1499', 'category_archive').session
  session = edit(session, 'category_archive', { select_1503: 'Other income' })
  session = act(session, 'category_archive', 'button_1504').session
  assert.equal(session.records.categories.find(category => category.id === 'income')!.replacementId, 'other-income')
  assert.equal(financeMovement(session, id)!.categoryId, 'income')
  const offered = options(edit(session, 'transaction_new', { select_617: 'Income' }),
    'transaction_new', 'select_624') as { value: string }[]
  assert.ok(!offered.some(option => option.value === 'income'))
  session = { ...session, records: { ...session.records, ledger: { ...session.records.ledger,
    draftIds: {}, submissions: {}, nextId: 90 } } }
  const next = income(session, 'income')
  assert.equal(next.destination, 'transaction')
  assert.equal(financeMovement(next.session, next.session.records.ledger.selectedMovementId)!.categoryId, 'other-income')
})

test('ordinary income form consumes selected account and category; retry is idempotent', () => {
  let session = edit(fresh(), 'income_new', { 'finance-income-category': 'other-income',
    'finance-income-account': 'eur', input_2205: '7.31' })
  session = act(session, 'income_new', 'button_2208').session
  const id = session.records.ledger.selectedMovementId
  assert.equal(financeMovement(session, id)!.categoryId, 'other-income')
  assert.equal(financeMovement(session, id)!.accountId, 'eur')
  const count = financeMovements(session).length
  assert.equal(financeMovements(act(session, 'income_new', 'button_2208').session).length, count)
})

test('schedule account IDs survive rename, reopen and occurrence commit; historical labels stay immutable', () => {
  let session = act(fresh(), 'schedule_failed', 'button_1184').session
  session = edit(session, 'software_schedule_edit', { select_1162: 'main' })
  session = act(session, 'software_schedule_edit', 'button_1172').session
  const original = selectFinanceReportSnapshot(session)
  session = act(edit(session, 'account_edit', { input_800: 'Operating bank' }), 'account_edit', 'button_803').session
  // Use the supported account editor control identities, not a direct record mutation.
  assert.equal(session.records.ledger.accounts.main!.name, 'Operating bank')
  assert.equal(session.records.settings.schedules.software!.accountId, 'main')
  session = act(session, 'software_schedule_fixed', 'button_1187', 'software_schedule_edit').session
  assert.equal(settingsFieldValues(session, 'software_schedule_edit').select_1162, 'main')
  session = act(session, 'software_schedule_edit', 'button_7396', 'schedules').session
  const result = act(session, 'software_missed_entry', 'button_634')
  assert.equal(result.destination, 'software_missed_saved')
  const cash = financeMovement(result.session, 'schedule-software-2026-11-01')!
  assert.equal(cash.accountId, 'main'); assert.equal(cash.account, 'Operating bank')
  assert.equal(original.sources.find(source => source.accountId === 'main')!.account, 'Main account')
  assert.equal(selectFinanceReportSnapshot(session).sources.find(source => source.accountId === 'main')!.account,
    'Operating bank')
  assert.equal(original.balances.find(account => account.accountId === 'main')!.account, 'Main account')
})

test('archiving a schedule account blocks save and occurrence until deliberate active-account recovery', () => {
  let session = fresh()
  session = edit(session, 'schedule_new', { select_1162: 'old-eur' })
  assert.equal(act(session, 'schedule_new', 'button_1172').destination, 'schedule_new')
  session = act(session, 'schedule_failed', 'button_1185', 'software_missed_entry').session
  const blocked = act(session, 'software_missed_entry', 'button_634')
  assert.equal(blocked.destination, 'software_missed_entry')
  assert.equal(financeMovement(blocked.session, 'schedule-software-2026-11-01'), undefined)
  session = edit(blocked.session, 'software_missed_entry', { select_619: 'eur' })
  assert.equal(act(session, 'software_missed_entry', 'button_634').destination, 'software_missed_saved')
})

test('dated GBP to CZK rate repairs only the exact pair/date and refreshes a committed report', () => {
  let session = edit(fresh(), 'reports', { input_1301: '2026-11-02', input_1302: '2026-11-02', select_1304: 'CZK' })
  session = act(session, 'reports', 'section_1311', 'report_income').session
  const before = session.records.reports.current!
  assert.ok(before.sources.some(source => source.currency === 'GBP' && source.exclusion === 'missing-rate'))
  session = edit(session, 'exchange_rate_edit', { select_1464: 'GBP', select_1465: 'CZK', input_1467: '2026-11-02',
    input_1468: '29.0000', input_1469: 'Reviewed statement' })
  session = act(session, 'exchange_rate_edit', 'button_1471').session
  const after = session.records.reports.current!
  assert.ok(after.sources.filter(source => source.currency === 'GBP').every(source => !source.exclusion))
  assert.ok(before.sources.filter(source => source.currency === 'GBP').every(source => source.exclusion === 'missing-rate'))
  assert.equal(after.sources.find(source => source.currency === 'GBP')!.conversion!.rate, '29.0000')
  const adjacent = selectFinanceReportSnapshot(session, { ...after.scope, from: '2026-11-03', to: '2026-11-03' })
  assert.ok(adjacent.sources.some(source => source.currency === 'GBP' && source.exclusion === 'missing-rate'))
  assert.equal(session.records.rates.some(rate => rate.from === 'CZK' && rate.to === 'GBP'), false)
  assert.equal(convertReportMinor(145, 2, 2, '0.7'), 102)
})

test('rates reject nonfinite/nonpositive values, equal pairs and invalid dates; Cancel retains saved rate', () => {
  const invalid: Record<string, string>[] = [{ input_1468: '0' }, { input_1468: '-1' }, { input_1468: 'Infinity' },
    { input_1468: 'NaN' }, { input_1468: '1e2' }, { input_1467: '2026-02-30' }, { select_1465: 'EUR' }]
  for (const values of invalid) {
    const result = act(edit(fresh(), 'exchange_rate_edit', values), 'exchange_rate_edit', 'button_1471')
    assert.equal(result.destination, 'exchange_rate_edit'); assert.equal(result.session.records.rates.length, 0)
  }
  let session = act(edit(fresh(), 'exchange_rate_edit', { select_1464: 'JPY', select_1465: 'KWD',
    input_1468: '0.001729' }), 'exchange_rate_edit', 'button_1471').session
  session = act(edit(session, 'exchange_rate_edit', { input_1468: '99' }), 'exchange_rate_edit', 'button_1472').session
  assert.equal(session.records.rates[0]!.rate, '0.001729')
})

test('explicit year-start day is saved and snapshotted without changing manual dates or defaults', () => {
  let session = edit(fresh(), 'reporting_preferences', { select_1443: 'April', 'finance-year-start-day': '6' })
  session = act(session, 'reporting_preferences', 'button_1445').session
  assert.equal(session.records.settings.preferences.yearStartDay, 6)
  assert.equal(settingsFieldValues(session, 'reporting_preferences')['finance-year-start-day'], '6')
  session = edit(session, 'reports', { input_1301: '2026-04-06', input_1302: '2027-04-05' })
  session = act(session, 'reports', 'section_1311', 'report_income').session
  assert.deepEqual(session.records.reports.current!.financialYear, { from: '2026-04-06', to: '2027-04-05' })
  assert.equal(selectFinanceReportScope(session).yearStartDay, 6)
  const spanning = selectFinanceReportSnapshot(session, { ...selectFinanceReportScope(session), to: '2027-04-06' })
  assert.equal(spanning.financialYear, null)
  assert.equal(spanning.scope.from, '2026-04-06'); assert.equal(spanning.scope.to, '2027-04-06')
  assert.equal(fresh().records.settings.preferences.yearStartDay, 1)
  session = act(edit(session, 'reporting_preferences', { 'finance-year-start-day': '31' }),
    'reporting_preferences', 'button_1445').session
  assert.equal(session.records.settings.preferenceEditor!.error, 'settingsYearStart')
  assert.deepEqual(sharedFinanceFieldErrors('reporting_preferences', session), {
    'finance-year-start-day': 'validation.settingsYearStart',
  })
  session = act(session, 'reporting_preferences', 'button_7830', 'preferences').session
  assert.equal(session.records.settings.preferences.yearStartDay, 6)
  assert.deepEqual(sharedFinanceFieldErrors('reporting_preferences', session), {})
})
