import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { financeRoutePresentations, financeTaskHome, financeTaskRoutes } from '../src/components/features/finance/finance-task-routes'
import { financeTaskBackground, financeTaskRouteState, readFinanceTaskOrigin } from '../src/components/features/finance/finance-task-navigation'
import { financeTaskContent, findFinanceTaskControl, findFinanceTaskDismiss } from '../src/components/features/finance/finance-task-content'
import { initialFinanceRecords } from '../src/components/features/finance/finance-records'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const assignments = read('../../docs/testing/finance-mock/completeness-20261107/layout/assignments.json')
const desktop: Record<string, MockScreen> = read('../src/components/features/finance/data/desktop.json')
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])

test('the credit task keeps agent preparation as a workflow action and Back as dismissal', () => {
  const state = read('../src/components/features/finance/data/manifest.json').defaults
  const session = { state, fields: {}, savedFields: {}, records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' }
  const task = financeTaskRoutes.invoice_credit!
  const projected = projectFinanceRecords(desktop.invoice_credit!, 'invoice_credit', session, desktop)
  const content = financePresentation(projected).content
  const back = content[0]!.children!.find(node => node.id === 'button_7027')!
  const dismiss = findFinanceTaskDismiss(content, session.state)
    ?? findFinanceTaskControl(content, task.dismissId) ?? back
  assert.equal(dismiss.id, 'button_7027')
  const compact = financeTaskContent(content.slice(2), session.state, dismiss.id)
  const prepare = compact.actions.find(node => node.id === 'button_1027')!
  assert.ok(prepare)
  assert.equal(applyFinanceCommand(session, { screen: 'invoice_credit', nodeId: prepare.id,
    actions: prepare.interaction ?? [] }).destination, 'agent_credit')
})

test('projected home and Retail Cancel commands supply exactly the shared dismissal action', () => {
  const session = { state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' }
  for (const id of ['overview_customise', 'retail_setup', 'retail_account_new', 'retail_capture']) {
    const content = financePresentation(projectFinanceRecords(desktop[id]!, id, session, desktop)).content
    const dismiss = findFinanceTaskDismiss(content, session.state)
    assert.ok(dismiss, id)
    const compact = financeTaskContent(content.slice(2), session.state, dismiss.id)
    assert.equal(compact.actions.filter(node => node.id === dismiss.id).length, 0, id)
    assert.equal(flatten(compact.nodes).filter(node => node.id === dismiss.id).length, 0, id)
  }
})

test('every financial route has exactly one explicit page/dialog disposition and a reachable page home', () => {
  const ids: string[] = assignments.groups.flatMap((group: { ids: string[] }) => group.ids)
  assert.equal(ids.length, 495)
  assert.deepEqual(Object.keys(financeRoutePresentations).sort(), ids.sort())
  for (const [id, task] of Object.entries(financeTaskRoutes)) {
    assert.equal(financeRoutePresentations[financeTaskHome(id)]?.kind, 'page', id)
    assert.ok(desktop[task.home], id)
    if (task.dismissId) assert.ok(findFinanceTaskControl(desktop[id]!.content, task.dismissId), id)
  }
  for (const id of ['receipt_review', 'receipt_manual', 'receipt_edit_ready', 'receipt_lines', 'invoice_new',
    'invoice_lines', 'transaction_new', 'transaction_edit', 'account_new', 'schedule_new', 'analysis_new']) {
    assert.equal(financeRoutePresentations[id]?.kind, 'page', id)
  }
})

test('task origins are presentation-only addresses and expire with their session/team', () => {
  const origin = { screenId: 'receipts', receiptId: 'harbour', reportSourceId: 'report-source-2', page: 1, pageSize: 3,
    retailAccountId: 'retail-account-2', retailReceiptId: 'retail-receipt-3', movementId: 'harbour', scheduleId: 'rent',
    triggerId: 'button_62', epoch: 2, generation: 'team-one' }
  const state = financeTaskRouteState('receipt_filters?receipt=harbour', origin)
  assert.deepEqual(readFinanceTaskOrigin(state, 2, 'team-one'), origin)
  assert.equal(readFinanceTaskOrigin(state, 3, 'team-one'), undefined)
  assert.equal(readFinanceTaskOrigin(state, 2, 'team-two'), undefined)
  assert.equal(readFinanceTaskOrigin({ financeTaskOrigin: { ...origin, screenId: 'receipt_filters' } }, 2, 'team-one'), undefined)
  assert.equal(readFinanceTaskOrigin({ financeTaskOrigin: { ...origin, page: -2 } }, 2, 'team-one'), undefined)
  assert.equal(readFinanceTaskOrigin({ financeTaskOrigin: { ...origin, reportSourceId: 2 } }, 2, 'team-one'), undefined)
  assert.equal(readFinanceTaskOrigin({ financeTaskOrigin: { ...origin, retailAccountId: 2 } }, 2, 'team-one'), undefined)
  assert.equal(readFinanceTaskOrigin({ financeTaskOrigin: { ...origin, retailReceiptId: 2 } }, 2, 'team-one'), undefined)
  assert.equal(readFinanceTaskOrigin({ financeTaskOrigin: { ...origin, movementId: 2 } }, 2, 'team-one'), undefined)
  assert.equal(readFinanceTaskOrigin({ financeTaskOrigin: { ...origin, scheduleId: 2 } }, 2, 'team-one'), undefined)
  assert.equal(financeTaskRouteState('receipt_review', origin), undefined)
  assert.equal(financeTaskBackground('supplier_new', { state: {}, fields: {}, savedFields: {},
    records: initialFinanceRecords(), epoch: 2, menuScreen: 'overview' }, 'team-two', state).screenId, 'suppliers')
})

test('compact presentation retains every authored financial control exactly once without mutating source', () => {
  for (const [id, task] of Object.entries(financeTaskRoutes)) {
    const source = desktop[id]!, before = JSON.stringify(source)
    const content = financePresentation(source).content.slice(2)
    const state = read('../src/components/features/finance/data/manifest.json').defaults
    const compact = financeTaskContent(content, state, task.dismissId)
    const expected = flatten(content).filter(node => ['input', 'select', 'textarea', 'upload'].includes(node.component))
    const actual = flatten(compact.nodes)
    for (const field of expected) {
      assert.equal(actual.filter(node => node.id === field.id).length, 1, `${id}/${field.id}`)
    }
    assert.equal(JSON.stringify(source), before)
    assert.equal(new Set(compact.actions.map(node => node.id)).size, compact.actions.length)
    assert.ok(!compact.actions.some(node => node.id === task.dismissId))
  }
})
