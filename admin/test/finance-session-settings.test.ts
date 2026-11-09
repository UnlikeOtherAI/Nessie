import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { presentFinanceList, setFinanceSearch } from '../src/components/features/finance/finance-search'
import { previewSchedule } from '../src/components/features/finance/schedule-model'
import { selectFinancePreferences, selectFinanceReportScope,
  resolveFinanceCategoryForNewUse } from '../src/components/features/finance/settings-model'
import { settingsFieldValues } from '../src/components/features/finance/settings-runtime'
import { visibleNode, type MockNode, type MockScreen } from '../src/components/features/finance/mock-types'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const projected = (session: FinanceSession, screen: string) =>
  projectFinanceRecords(screens[screen]!, screen, session)
const act = (session: FinanceSession, screen: string, nodeId: string, route?: string) => {
  const node = flatten(projected(session, screen).content).find(item => item.id === nodeId)
  return applyFinanceCommand(session, { screen, nodeId,
    actions: route ? [{ type: 'navigation', targetRoute: route }] : node?.interaction ?? [] })
}
const edit = (session: FinanceSession, screen: string, values: Record<string, string>) => Object.entries(values)
  .reduce((current, [id, value]) => setFinanceSearch(current, screen, id, value), session)
const json = (session: FinanceSession, screen: string) => JSON.stringify(projected(session, screen))
const withMissedRent = (): FinanceSession => {
  const session = initial()
  // A genuinely missed occurrence, distinct from the retained historical rent in the ordinary seed.
  session.records.settings.schedules.rent = { ...session.records.settings.schedules.rent!,
    occurrences: {}, missedDate: '2026-11-01' }
  return session
}

test('visible rent pause persists while rent Save cannot repair software', () => {
  let session = initial()
  const pause = flatten(projected(session, 'schedule').content).find(node => node.id === 'button_1156')!
  assert.ok(visibleNode(pause, session.state))
  session = act(session, 'schedule', pause.id).session
  assert.equal(session.records.settings.schedules.rent!.status, 'paused')
  assert.equal(resolveFinanceDestination('schedule', session), 'schedule_paused')
  assert.match(json(session, 'schedules'), /Paused/)
  session = act(session, 'schedule_paused', 'button_1175').session
  session = act(session, 'schedule_resume', 'button_1181').session
  assert.equal(session.records.settings.schedules.rent!.status, 'paused')
  session = edit(session, 'schedule_new', { input_1161: '875.00' })
  session = act(session, 'schedule_new', 'button_1172').session
  assert.equal(session.records.settings.schedules.rent!.amount, '875.00')
  assert.equal(session.records.settings.schedules.software!.status, 'attention')
})

test('repair consumes chosen account currency and all common schedule inputs', () => {
  let session = act(initial(), 'schedule_failed', 'button_1184').session
  session = edit(session, 'software_schedule_edit', { select_1162: 'Main account · GBP', input_1161: '41.25',
    input_1160: 'Annual software', select_1164: 'Travel', input_1166: '15', input_1167: '2026-12-15',
    select_1170: 'Europe/Prague' })
  const saved = act(session, 'software_schedule_edit', 'button_1172')
  assert.equal(saved.destination, 'software_schedule_fixed')
  assert.equal(saved.session.records.settings.schedules.software!.amount, '41.25')
  assert.match(json(saved.session, 'schedules'), /Annual software/)
  assert.equal(saved.session.records.settings.schedules.rent!.amount, '800.00')
})

test('custom validation stays in the editor; corrected preview and save use end count', () => {
  let session = edit(initial(), 'schedule_custom', { input_2142: '0', input_2176: '77.00' })
  let result = act(session, 'schedule_custom', 'button_2182')
  assert.equal(result.destination, 'schedule_custom')
  assert.equal(result.session.records.settings.scheduleEditor?.error, 'scheduleInterval')
  session = edit(result.session, 'schedule_custom', { input_2142: '7', select_2178: 'After a number of entries',
    input_2179: '2', input_2144: '2026-11-09' })
  assert.match(json(session, 'schedule_custom'), /2026-11-16/)
  result = act(session, 'schedule_custom', 'button_2182')
  const record = result.session.records.settings.schedules.custom!
  assert.deepEqual(previewSchedule(record), ['2026-11-09', '2026-11-16'])
  assert.equal(record.amount, '77.00')
  assert.match(json(result.session, 'schedules'), /Custom interval/)
  const again = act(result.session, 'schedule_custom', 'button_2182')
  assert.equal(Object.keys(again.session.records.settings.schedules).length, 4)
})

test('weekly weekday and yearly missing-day/end policies are consumed', () => {
  let session = edit(initial(), 'schedule_weekly', { checkbox_2137: 'false', input_2138: '2' })
  session = act(session, 'schedule_weekly', 'button_2152').session
  assert.deepEqual(previewSchedule(session.records.settings.schedules.weekly!), ['2026-11-09', '2026-11-23', '2026-12-07'])
  session = edit(initial(), 'schedule_yearly', { input_2139: '2', input_2140: '29',
    select_2141: 'Skip non-leap years', select_2163: 'After a number of entries', input_2164: '1' })
  session = act(session, 'schedule_yearly', 'button_2167').session
  assert.deepEqual(previewSchedule(session.records.settings.schedules.yearly!), ['2028-02-29'])
})

test('resume review keeps rent paused until one identified occurrence is recorded', () => {
  let session = act(withMissedRent(), 'schedule', 'button_1156').session
  session = edit(session, 'schedule_resume', { select_1179: 'Review the missed entry before recording' })
  const review = act(session, 'schedule_resume', 'button_1180')
  assert.equal(review.destination, 'software_missed_entry')
  assert.equal(review.session.records.settings.schedules.rent!.status, 'paused')
  session = edit(review.session, 'software_missed_entry', { input_621: '825.00', input_618: 'Landlord',
    input_625: 'Rent-Nov', input_626: 'Reviewed late', input_627: 'Studio, Rent' })
  session = act(session, 'software_missed_entry', 'button_634').session
  const occurrence = session.records.settings.schedules.rent!.occurrences['2026-11-01']!
  assert.equal(session.records.movements[occurrence.movementId!]!.amount, '-825.00')
  assert.equal(session.records.movements[occurrence.movementId!]!.note, 'Reviewed late')
  assert.equal(session.records.settings.schedules.rent!.status, 'active')
  assert.equal(session.records.settings.schedules.software!.status, 'attention')
  const repeated = act(session, 'software_missed_entry', 'button_634').session
  assert.equal(Object.keys(repeated.records.movements).filter(id => id.startsWith('schedule-')).length, 1)
  assert.equal(resolveFinanceDestination('software_missed_entry', repeated), 'software_missed_saved')
  assert.match(json(repeated, 'software_missed_saved'), /825.00/)
  const heading = flatten(projected(repeated, 'software_missed_saved').content)
    .find(node => node.component === 'heading' && node.props?.level === 1)
  assert.equal(heading?.props?.text, 'Studio rent · entry recorded')
})

test('skip disposition and generated-entry filter retain scope and exclude unrelated cash', () => {
  let session = act(withMissedRent(), 'schedule', 'button_1156').session
  session = act(session, 'schedule_resume', 'button_1180').session
  assert.equal(session.records.settings.schedules.rent!.occurrences['2026-11-01']?.disposition, 'skipped')
  session = act(session, 'schedule', 'button_1157').session
  assert.ok(!json(session, 'transactions').includes('OL-1082'))
  assert.match(json(session, 'transactions'), /0 recorded entries/)
})

test('template save is idempotent, cancel discards and use retains the missed-entry task', () => {
  let session = act(initial(), 'templates', 'button_7377').session
  session = edit(session, 'template_edit', { input_1195: 'Annual licence', input_1196: 'Vendor', input_1199: '90.00' })
  session = act(session, 'template_edit', 'button_1200').session
  session = act(session, 'template_edit', 'button_1200').session
  assert.equal(Object.keys(session.records.settings.templates).length, 4)
  assert.match(json(session, 'templates'), /Annual licence/)
  session = act(session, 'templates', 'finance-template-edit-supplies', 'template_edit').session
  session = edit(session, 'template_edit', { input_1195: 'Unsaved' })
  session = act(session, 'template_edit', 'button_7396').session
  session = act(session, 'templates', 'finance-template-edit-template-1', 'template_edit').session
  assert.equal(settingsFieldValues(session, 'template_edit').input_1195, 'Annual licence')
  session = act(session, 'software_missed_entry', 'button_635').session
  session = act(session, 'templates', 'finance-template-edit-template-1', 'template_edit').session
  const result = act(session, 'template_edit', 'button_1201')
  assert.equal(result.destination, 'software_missed_entry')
  assert.equal(settingsFieldValues(result.session, 'software_missed_entry').input_621, '90.00')
  assert.equal(settingsFieldValues(result.session, 'software_missed_entry').input_618, 'Vendor')
  assert.equal(settingsFieldValues(result.session, 'software_missed_entry').input_622, '2026-11-01')
})

test('category drafts never cross records and archive uses the selected replacement', () => {
  let session = act(initial(), 'categories', 'button_1494').session
  session = edit(session, 'category_new', { input_3500: 'Training' })
  session = act(session, 'category_new', 'button_3503').session
  session = act(session, 'category_new', 'button_3503').session
  assert.equal(session.records.categories.filter(item => item.name === 'Training').length, 1)
  session = act(session, 'categories', 'finance-category-open-category-1', 'category_edit').session
  session = edit(session, 'category_edit', { input_1495: 'Unsaved Training' })
  session = act(session, 'category_edit', 'button_7935').session
  session = act(session, 'categories', 'finance-category-open-office', 'category_edit').session
  assert.equal(settingsFieldValues(session, 'category_edit').input_1495, 'Office supplies')
  session = act(session, 'category_edit', 'button_1499').session
  assert.match(json(session, 'category_archive'), /Office supplies/)
  session = edit(session, 'category_archive', { select_1503: 'Travel' })
  session = act(session, 'category_archive', 'button_1504').session
  assert.equal(resolveFinanceCategoryForNewUse(session, 'office')?.id, 'travel')
  assert.equal(session.records.receipts.byId.office!.values.category, 'Office supplies')
  assert.equal(session.records.categories.find(item => item.id === 'category-1')?.name, 'Training')
  const categories = flatten(projected(session, 'transaction_new').content).find(node => node.id === 'select_624')!
  assert.ok(!(categories.props!.options as string[]).includes('Office supplies'))
})

test('dated rate rejects non-finite/invalid inputs, corrects one list row and changes chart values', () => {
  for (const value of ['Infinity', '1e309', '0', '-1', 'abc']) {
    const draft = edit(initial(), 'exchange_rate_edit', { input_1468: value })
    const result = act(draft, 'exchange_rate_edit', 'button_1471')
    assert.equal(result.destination, 'exchange_rate_edit')
    assert.equal(result.session.records.rates.length, 0)
  }
  let session = edit(initial(), 'exchange_rate_edit', { input_1467: '' })
  assert.equal(act(session, 'exchange_rate_edit', 'button_1471').destination, 'exchange_rate_edit')
  session = act(initial(), 'exchange_rate_edit', 'button_1471').session
  const rateRows = flatten(projected(session, 'exchange_rates').content).find(node => node.id === 'table_1459')!
  const rows = rateRows.props!.rows as Record<string, string>[]
  assert.equal(rows.filter(item => item.c0 === 'EUR → GBP' && item.c1 === '2026-11-02').length, 1)
  const chart = flatten(projected(session, 'report_income').content).find(node => node.id === 'report-income-chart')!
  assert.match(JSON.stringify(chart.props!.reportChart), /25.23|145.23/)
  session = edit(session, 'exchange_rate_edit', { input_1468: '0.90' })
  session = act(session, 'exchange_rate_edit', 'button_1472').session
  assert.equal(settingsFieldValues(session, 'exchange_rate_edit').input_1468, '0.87')
})

test('preferences commit apart from drafts; validated report snapshots retain effective currency and basis', () => {
  let session = edit(initial(), 'reporting_preferences', { select_1441: 'CZK', select_1442: 'Europe/Prague', select_1443: 'April' })
  assert.equal(selectFinancePreferences(session).currency, 'GBP')
  session = act(session, 'reporting_preferences', 'button_1445').session
  assert.equal(selectFinancePreferences(session).currency, 'CZK')
  assert.equal(settingsFieldValues(session, 'reports').select_1304, 'CZK')
  session = edit(session, 'reports', { input_1301: '2026-12-01', input_1302: '2026-11-01' })
  assert.equal(act(session, 'reports', 'section_1311', 'report_income').destination, 'reports')
  session = edit(session, 'reports', { input_1301: '2026-10-01', input_1302: '2026-10-31' })
  session = act(session, 'reports', 'section_1311', 'report_income').session
  assert.deepEqual(selectFinanceReportScope(session), { from: '2026-10-01', to: '2026-10-31', currency: 'CZK',
    timezone: 'Europe/Prague', yearStart: 'April', yearStartDay: 1 })
  session = edit(session, 'reporting_preferences', { select_1441: 'EUR' })
  session = act(session, 'reporting_preferences', 'button_7830').session
  assert.equal(settingsFieldValues(session, 'reporting_preferences').select_1441, 'CZK')
})

test('tag creation commits actual name once and blank input cannot report success', () => {
  let session = edit(initial(), 'tags', { input_1508: 'December' })
  session = act(session, 'tags', 'button_1509').session
  assert.match(json(session, 'tags_saved'), /December is available/)
  session = edit(session, 'tags', { input_1508: 'December' })
  session = act(session, 'tags', 'button_1509').session
  assert.equal(session.records.settings.tags.filter(item => item.name === 'December').length, 1)
  session = edit(session, 'tags', { input_1508: ' ' })
  assert.equal(act(session, 'tags', 'button_1509').destination, 'tags')
})

test('receipt review defaults commit separately and local mailbox check has retained prerequisites', () => {
  let session = edit(initial(), 'review_defaults', { checkbox_1527: 'false', checkbox_1528: 'false',
    select_1529: 'Exempt' })
  assert.equal(selectFinancePreferences(session).requireCategory, true)
  session = act(session, 'review_defaults', 'button_1531').session
  assert.equal(selectFinancePreferences(session).requireCategory, false)
  assert.equal(selectFinancePreferences(session).taxTreatment, 'Exempt')
  assert.equal(act(session, 'connection_return', 'button_1591').destination, 'connection_reconnect')
  session = act(session, 'connection_reconnect', 'button_1587').session
  session = act(session, 'connection_return', 'button_1591').session
  assert.equal(session.records.settings.mailboxConnection, 'checked')
  assert.match(json(session, 'connection_reconnect'), /connection check is complete/)
})

test('missed drafts stay with their schedule and transfers retain both movement identities', () => {
  let session = act(initial(), 'schedule', 'button_1156').session
  session = edit(session, 'schedule_resume', { select_1179: 'Review the missed entry before recording' })
  session = act(session, 'schedule_resume', 'button_1180').session
  session = edit(session, 'software_missed_entry', { input_621: '999.00', input_618: 'Rent only' })
  session = act(session, 'schedules', 'finance-schedule-open-software', 'schedule_failed').session
  session = act(session, 'schedule_failed', 'button_1185').session
  assert.equal(settingsFieldValues(session, 'software_missed_entry').input_621, '29.00')
  assert.equal(settingsFieldValues(session, 'software_missed_entry').input_618, 'Software supplier')
  session = edit(session, 'software_missed_entry', { select_617: 'Transfer', select_619: 'Euro account · EUR',
    select_678: 'Main account · GBP', input_621: '29.00', input_681: '25.23' })
  session = act(session, 'software_missed_entry', 'button_634').session
  const occurrence = session.records.settings.schedules.software!.occurrences['2026-11-01']!
  assert.equal(occurrence.movementIds?.length, 2)
  assert.equal(session.records.movements[occurrence.movementIds![1]!]!.amount, '25.23')
  assert.deepEqual(act(session, 'software_missed_entry', 'button_634').session.records.movements,
    session.records.movements)
})

test('seeded Travel and Income names save by identity; empty corrections remain recoverable', () => {
  let session = act(initial(), 'categories', 'finance-category-open-travel', 'category_edit').session
  session = edit(session, 'category_edit', { input_1495: ' ' })
  assert.equal(act(session, 'category_edit', 'button_1498').destination, 'category_edit')
  session = edit(session, 'category_edit', { input_1495: 'Work journeys' })
  session = act(session, 'category_edit', 'button_1498').session
  assert.equal(session.records.categories.find(item => item.id === 'travel')?.name, 'Work journeys')
  session = act(session, 'categories', 'finance-category-open-income', 'category_edit').session
  session = edit(session, 'category_edit', { input_1495: 'Consulting' })
  session = act(session, 'category_edit', 'button_1498').session
  assert.equal(session.records.categories.find(item => item.id === 'income')?.name, 'Consulting')
  assert.equal(session.records.categories.find(item => item.id === 'office')?.name, 'Office supplies')
  session = edit(session, 'category_travel', { input_3198: 'Rail trips' })
  session = act(session, 'category_travel', 'button_3201').session
  assert.equal(session.records.categories.find(item => item.id === 'travel')?.name, 'Rail trips')
  assert.equal(session.records.categories.find(item => item.id === 'income')?.name, 'Consulting')
})

test('schedule no-match search recovers actual rows and Clear preserves committed settings', () => {
  let session = edit(initial(), 'schedules_no_matches', { input_2296: 'Studio rent' })
  const view = presentFinanceList(projected(session, 'schedules_no_matches'), 'schedules_no_matches', session, screens,
    { empty: 'No matching records', clear: 'Clear search', count: count => `${count} records` })
  assert.equal(view.pagination?.total, 1)
  assert.equal(flatten(view.screen.content).find(node => node.id === 'input_2296')?.props?.value, 'Studio rent')
  assert.match(JSON.stringify(view.screen), /Studio rent/)
  session = act(session, 'schedules_no_matches', 'button_2298').session
  assert.equal(session.state.finance_search_schedules, '')
  assert.equal(session.records.settings.schedules.rent!.amount, '800.00')
})

test('pausing a future schedule offers resume without inventing a missed occurrence', () => {
  let session = act(initial(), 'schedules', 'finance-schedule-open-weekly', 'schedule_weekly_saved').session
  session = act(session, 'schedule_weekly_saved', 'finance-schedule-pause', 'schedule_paused').session
  session = act(session, 'schedule_paused', 'button_1175').session
  assert.equal(flatten(projected(session, 'schedule_resume').content).some(node => node.id === 'select_1179'), false)
  session = act(session, 'schedule_resume', 'button_1180').session
  assert.equal(session.records.settings.schedules.weekly!.status, 'active')
  assert.deepEqual(session.records.settings.schedules.weekly!.occurrences, {})
})
