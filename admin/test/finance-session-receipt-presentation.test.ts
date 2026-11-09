import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { receiptNavigationPath, withReceiptRoute } from '../src/components/features/finance/receipt-route'
import { receiptViewState } from '../src/components/features/finance/receipt-record'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const raw = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const screens = financeInventory(raw)
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const initial = (): FinanceSession => ({ state: {}, records: initialFinanceRecords(), fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'overview' })

test('queue review controls keep exact receipt addresses after another receipt was selected', () => {
  const session = withReceiptRoute(initial(), 'internet')
  session.state = receiptViewState(session, 'review_queue')
  const projected = projectFinanceRecords(screens.review_queue!, 'review_queue', session, screens)
  const rows = nodes(projected.content)
  for (const [id, receipt, destination] of [['button_4170', 'office', 'receipt_review'],
    ['button_4171', 'eurotrain', 'receipt_fx']] as const) {
    assert.equal(rows.filter(node => node.id === id).length, 1)
    const row = rows.find(node => node.id === `receipt-open:${receipt}`)!
    const control = nodes(row.children ?? []).find(node => node.id === id)!
    assert.ok(control)
    const result = applyFinanceCommand(session, { screen: 'review_queue', nodeId: id, actions: control.interaction ?? [] })
    const address = new URL(receiptNavigationPath(result.destination!, result.session), 'https://nessie.invalid')
    assert.equal(address.pathname, `/finance/${destination}`)
    assert.equal(address.searchParams.get('receipt'), receipt)
    assert.deepEqual(result.session.records.receipts, session.records.receipts)
  }
})

test('resolved receipt queues do not retain detached review commands', () => {
  const session = initial()
  session.records.receipts.byId.office!.status = 'Ready'
  session.records.receipts.byId.eurotrain!.status = 'Deleted'
  session.state = receiptViewState(session, 'review_queue')
  const projected = projectFinanceRecords(screens.review_queue!, 'review_queue', session, screens)
  assert.ok(!nodes(projected.content).some(node => ['button_4170', 'button_4171'].includes(node.id)))
})
