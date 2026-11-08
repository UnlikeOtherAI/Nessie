import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { financeTaskContent } from '../src/components/features/finance/finance-task-content'
import { financeTaskRoutes } from '../src/components/features/finance/finance-task-routes'
import { reviewedLedgerImport } from '../src/components/features/finance/ledger-imports'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { sharedFinanceFieldErrors } from '../src/components/features/finance/finance-field-errors'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const desktop = read('../src/components/features/finance/data/desktop.json') as Record<string, MockScreen>
const mobile = read('../src/components/features/finance/data/mobile.json') as Record<string, MockScreen>
const defaults = read('../src/components/features/finance/data/manifest.json').defaults
const assignments = read('../../docs/testing/finance-mock/completeness-20261107/layout/assignments.json')
const initial = (): FinanceSession => ({ records: initialFinanceRecords(), state: { ...defaults }, fields: {},
  savedFields: {}, menuScreen: 'overview', epoch: 0 })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const view = (id: string, session = initial(), phone = false) => {
  const inventory = financeInventory(desktop, phone ? mobile : undefined)
  return financePresentation(projectFinanceRecords(inventory[`${phone ? 'm_' : ''}${id}`]!, id, session, inventory)).content
}
const act = (session: FinanceSession, screen: string, id: string, destination: string) => applyFinanceCommand(session,
  { screen, nodeId: id, actions: [{ type: 'navigation', targetRoute: destination }] })

test('each reviewed import has one identified table, including the corrected or distinct-reference row', () => {
  for (const phone of [false, true]) for (const [id, count] of Object.entries({ import_preview: 5, import_confirm: 5,
    import_corrected: 6, import_confirm_corrected: 6, import_duplicate_included: 6,
    import_row_excluded: 5, import_excluded_confirm: 5 })) {
    const all = nodes(view(id, initial(), phone)), tables = all.filter(node => node.component === 'table')
    assert.equal(tables.length, 1, `${id}/${phone}`)
    const rows = tables[0]!.props!.rows as { id: string; c0: string; c1: string; c2: string }[]
    assert.equal(rows.length, count, id)
    assert.equal(new Set(rows.map(row => row.id)).size, count)
    if (id.includes('corrected')) assert.ok(rows.some(row => row.c0.includes('Unknown payee') && row.c2 === '-£18.00'))
    if (id === 'import_duplicate_included') assert.ok(rows.some(row => row.c0.includes('OL-1082-B') && row.c2 === '-£120.00'))
    assert.equal(all.filter(node => node.id === 'section_2833').length, 0)
  }
  const table = nodes(view('import_preview')).find(node => node.component === 'table')!
  assert.equal(table.presentation?.kind, 'table')
  if (table.presentation?.kind === 'table') {
    const [action] = Object.values(table.presentation.rowActions!)
    assert.equal(action!.id, 'section_2833')
    assert.equal(act(initial(), 'import_preview', action!.id, 'import_confirm').destination, 'import_confirm')
  }
})

test('completed readback uses reviewed snapshots and preserves exact exclusion reasons after a cash correction', () => {
  let session = initial()
  session.fields['import_upload:upload_1206'] = 'Retained customer statement.csv'
  session = act(session, 'import_confirm_corrected', 'button_3247', 'import_result_corrected').session
  const batch = Object.values(session.records.ledger.imports)[0]!
  batch.rows[0]!.payee = 'Sample file'
  session.records.movements[batch.rows[0]!.id] = { ...batch.rows[0]!, amount: '-999.00', revision: 2 }
  const all = nodes(view('import_result', session))
  const rows = all.find(node => node.id === 'ledger-import-entries')!.props!.rows as { id: string; c2: string }[]
  assert.equal(rows.find(row => row.id === batch.rows[0]!.id)!.c2, '-£64.00')
  assert.ok(JSON.stringify(all).includes('Sample file'), 'retained customer prose never re-enters authored-copy cleanup')
  const excluded = all.find(node => node.id === 'ledger-import-exclusions')!.props!.rows as { c0: string; c1: string }[]
  assert.deepEqual(excluded.map(row => ({ row: row.c0, reason: row.c1 })), batch.exclusions)
  const body = all.find(node => node.id === 'stack_7569')!.children!
  assert.equal(body.at(-1)!.id, 'row_1280')
  assert.ok(JSON.stringify(all).includes('Retained customer statement.csv'))
})

test('matching table retains exactly one control per candidate and completed snapshots remain uneditable', () => {
  const session = initial()
  const matching = nodes(view('reconcile_match', session)).find(node => node.id === 'ledger-statement-matching')!
  const rows = matching.props!.rows as { id: string; c0: string }[]
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length)
  assert.equal(matching.children!.length, rows.length)
  assert.ok(rows.every(row => matching.children!.some(control => control.id === row.c0)))
  const review = act(session, 'reconcile_match', 'button_2652', 'reconcile_ready')
  const finished = act(review.session, 'reconcile_ready', 'button_869', 'statement').session
  const controls = nodes(view('reconcile_match', finished)).filter(node => node.component === 'checkbox')
  assert.ok(controls.length && controls.every(node => node.props!.disabled === true))
  const statements = nodes(view('statement', finished)).filter(node => node.presentation?.kind === 'record')
  assert.ok(statements.length && statements.every(node => node.presentation?.kind === 'record' && node.presentation.table))
  assert.deepEqual(finished.records.movements, session.records.movements)
})

test('compact decisions preserve commit actions separately from safe dismissal', () => {
  const session = initial()
  session.records.ledger.importReview = reviewedLedgerImport(session, 'button_1273')
  const taskIds = ['import_currency_error', 'import_errors', 'import_eur', 'import_saved_mapping', 'import_sheet',
    'import_template', 'import_undo', 'reconcile', 'reconcile_card', 'reconcile_eur', 'reconcile_ready',
    'reconcile_card_ready', 'reconcile_eur_ready', 'reconcile_reopen']
  for (const id of taskIds) assert.ok(financeTaskRoutes[id], id)
  assert.equal(financeTaskRoutes.import_saved_mapping!.dismissWithoutCommand, true)
  for (const id of ['import_eur', 'reconcile', 'reconcile_card', 'reconcile_eur']) {
    assert.equal(financeTaskRoutes[id]!.dismissWithoutCommand, true)
  }
  for (const [screen, action] of [['import_eur', 'button_2258'], ['reconcile_card_ready', 'button_1858'],
    ['reconcile_eur_ready', 'button_1849'], ['reconcile_reopen', 'button_903']] as const) {
    const task = financeTaskRoutes[screen]!
    const compact = financeTaskContent(view(screen, session).slice(2), session.state, task.dismissId)
    assert.equal(compact.actions.filter(node => node.id === action).length, 1)
    assert.notEqual(task.dismissId, action)
  }
  const undo = nodes(view('import_undo', session)).find(node => node.id === 'button_1294')!
  assert.equal(undo.props!.variant, 'danger')
})

test('import/reconciliation errors attach only to their owning editable field, including inert background IDs', () => {
  for (const [screen, key, field] of [['import_errors', 'date', 'input_1254'], ['import_template', 'required', 'input_1222'],
    ['reconcile', 'amount', 'input_830'], ['reconcile_eur', 'date', 'input_1845'],
    ['reconcile_reopen', 'required', 'input_902']] as const) {
    const session = initial()
    session.records.ledger.error = { screen, key }
    assert.deepEqual(sharedFinanceFieldErrors(screen, session), { [field]: `ledgerValidation.${key}` })
    assert.deepEqual(sharedFinanceFieldErrors('other', session), {})
  }
})

test('all 41 assigned projections leave immutable copy and browser-local records untouched at both widths', () => {
  const session = initial(), source = JSON.stringify({ desktop, mobile, session })
  const ids = assignments.groups.filter((group: { id: string }) => ['11', '12'].includes(group.id))
    .flatMap((group: { ids: string[] }) => group.ids) as string[]
  assert.equal(ids.length, 41)
  for (const id of ids) for (const phone of [false, true]) {
    assert.ok(view(id, session, phone).length)
  }
  assert.equal(JSON.stringify({ desktop, mobile, session }), source)
})
