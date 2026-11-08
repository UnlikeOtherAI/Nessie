import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { scheduleEditor } from '../src/components/features/finance/schedule-model'
import { templateIssues } from '../src/components/features/finance/template-record'
import { missedEntryEditor, missedEntryIssues } from '../src/components/features/finance/schedule-record'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = financeInventory(JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')))
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const view = (session: FinanceSession, id: string): MockScreen =>
  projectFinanceRecords(screens[id]!, id, session, screens)
const act = (session: FinanceSession, screen: string, id: string) => {
  const node = nodes(view(session, screen).content).find(item => item.id === id)!
  assert.ok(node, id)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}

test('named invalid route uses the complete ordinary custom editor and commits corrected values once', () => {
  let session = initial()
  const body = nodes(financePresentation(view(session, 'schedule_invalid')).content)
  assert.equal(body.filter(node => node.id === 'input_2142').length, 1)
  assert.ok(body.some(node => node.id === 'input_2176')) // Amount remains reviewable before activation.
  assert.ok(!body.some(node => node.id === 'input_2403')) // No second, disconnected input.
  const invalid = act(session, 'schedule_invalid', 'button_2182')
  assert.equal(invalid.destination, 'schedule_invalid')
  assert.deepEqual(invalid.session.records.settings.schedules, session.records.settings.schedules)
  session = setFinanceSearch(invalid.session, 'schedule_invalid', 'input_2142', '7')
  session = setFinanceSearch(session, 'schedule_invalid', 'input_2180', '2027-01-01')
  const saved = act(session, 'schedule_invalid', 'button_2182')
  assert.equal(saved.destination, 'schedule_custom_saved')
  assert.equal(saved.session.records.settings.schedules.custom!.interval, 7)
  assert.equal(saved.session.records.settings.schedules.custom!.end, '2027-01-01')
  assert.equal(saved.session.records.settings.schedules.rent!.amount, '800.00')
})

test('Back retains the correction draft in the ordinary editor without activating a schedule', () => {
  let session = setFinanceSearch(initial(), 'schedule_invalid', 'input_2142', '7')
  const back = nodes(view(session, 'schedule_invalid').content).find(node => node.props?.label === 'Back')!
  const returned = act(session, 'schedule_invalid', back.id)
  session = returned.session
  assert.equal(returned.destination, 'schedule_custom')
  assert.equal(session.records.settings.schedules.custom, undefined)
  assert.equal(scheduleEditor(session, 'schedule_custom').values.interval, '7')
})

test('template rejection identifies every failed visible control without changing committed records', () => {
  let session = setFinanceSearch(initial(), 'template_edit', 'input_1195', '')
  session = setFinanceSearch(session, 'template_edit', 'input_1199', '-1')
  const result = act(session, 'template_edit', 'button_1200')
  assert.equal(result.destination, 'template_edit')
  assert.deepEqual(result.session.records.settings.templates, initial().records.settings.templates)
  const fields = nodes(view(result.session, 'template_edit').content)
  assert.equal(fields.find(node => node.id === 'input_1195')!.props!.errorKey, 'validation.nameRequired')
  assert.equal(fields.find(node => node.id === 'input_1199')!.props!.errorKey, 'validation.amountInvalid')
  assert.deepEqual(templateIssues({ name: 'Transfer', kind: 'Transfer', account: 'main', destination: 'main' }, initial()),
    { destination: 'transferAccounts' })
  assert.deepEqual(templateIssues({ name: 'Blank amount is intentional', kind: 'Expense', account: 'main',
    category: 'office', amount: '' }, initial()), {})
})

test('template review rows expose transfer destination and use text wrapping; saved names stay verbatim', () => {
  const session = initial()
  session.records.settings.templates.topup!.name = 'Prototype only: show another state'
  const row = nodes(view(session, 'templates').content).find(node => node.id === 'finance-template-edit-topup')!
  assert.equal(row.presentation?.kind, 'record')
  assert.match(JSON.stringify(row), /Euro account · EUR/)
  assert.match(JSON.stringify(row), /Prototype only: show another state/)
  assert.match(JSON.stringify(row), /schedulePresentation.reviewTemplate/)
})

test('saved recurrence readback names the committed rule, limit and preview in shared facts', () => {
  let session = setFinanceSearch(initial(), 'schedule_custom', 'input_2142', '7')
  session = setFinanceSearch(session, 'schedule_custom', 'select_2178', 'After a number of entries')
  session = setFinanceSearch(session, 'schedule_custom', 'input_2179', '2')
  const saved = act(session, 'schedule_custom', 'button_2182')
  const table = nodes(view(saved.session, 'schedule_custom_saved').content).find(node => node.id === 'paragraph_2186')!
  assert.equal(table.presentation?.kind, 'facts')
  const rows = table.props!.rows as Record<string, unknown>[]
  assert.ok(rows.some(row => row.valueKey === 'schedulePresentation.afterCount'
    && (row.valueValues as { count: number }).count === 2))
  assert.equal(rows.filter(row => ['schedulePresentation.nextEntry', 'schedulePresentation.followingEntry']
    .includes(String(row.labelKey))).length, 2)
})

test('missed-entry rejection associates errors with controls and cannot record an occurrence', () => {
  let session = setFinanceSearch(initial(), 'software_missed_entry', 'input_621', '')
  session = setFinanceSearch(session, 'software_missed_entry', 'input_618', '')
  const result = act(session, 'software_missed_entry', 'button_634')
  assert.equal(result.destination, 'software_missed_entry')
  assert.deepEqual(result.session.records.settings.schedules.software!.occurrences, {})
  const fields = nodes(view(result.session, 'software_missed_entry').content)
  assert.equal(fields.find(node => node.id === 'input_621')!.props!.errorKey, 'ledgerValidation.amount')
  assert.equal(fields.find(node => node.id === 'input_618')!.props!.errorKey, 'ledgerValidation.required')
  const editor = missedEntryEditor(initial())
  assert.deepEqual(missedEntryIssues(initial(), editor), { select_619: 'validation.activeAccount' })
  editor.values.account = 'eur'
  assert.deepEqual(missedEntryIssues(initial(), editor), {})
  editor.values.kind = 'Transfer'
  editor.values.destination = editor.values.account!
  assert.deepEqual(missedEntryIssues(initial(), editor), {
    select_678: 'validation.transferAccounts', input_681: 'ledgerValidation.amount',
  })
})
