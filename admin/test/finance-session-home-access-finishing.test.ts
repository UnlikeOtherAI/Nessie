import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { withRetailRoute } from '../src/components/features/finance/retail-route'
import { selectFinanceReportSnapshot } from '../src/components/features/finance/report-model'
import { newManualReceipt } from '../src/components/features/finance/receipt-model'
import { updateRetail } from '../src/components/features/finance/retail-record'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const initial = (): FinanceSession => ({ records: initialFinanceRecords(), fields: {}, savedFields: {}, state: {},
  menuScreen: 'overview', epoch: 0 })
const screens = financeInventory(JSON.parse(readFileSync(new URL(
  '../src/components/features/finance/data/desktop.json', import.meta.url), 'utf8')) as Record<string, MockScreen>)
const walk = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...walk(node.children ?? [])])
const project = (session: FinanceSession, id: string) =>
  walk(projectFinanceRecords(screens[id]!, id, session, screens).content)
const command = (session: FinanceSession, screen: string, nodeId: string, destination: string) =>
  applyFinanceCommand(session, { screen, nodeId, actions: [{ type: 'navigation', targetRoute: destination }] }).session
const field = (session: FinanceSession, screen: string, id: string, value: string) =>
  setFinanceSearch(session, screen, id, value)
const configured = () => command(field(initial(), 'retail_setup', 'select_1921', 'EUR'),
  'retail_setup', 'button_1923', 'retail_configured')
const account = (session: FinanceSession, name: string, currency: string, opening: string) => {
  session = command(session, 'retail_accounts', 'button_3632', 'retail_account_new')
  for (const [id, value] of Object.entries({ input_3614: name, select_3615: currency, input_3616: opening })) {
    session = field(session, 'retail_account_new', id, value)
  }
  return command(session, 'retail_account_new', 'button_3617', 'retail_account')
}

test('named account facts follow the explicit record route and keep canonical report/cash untouched', () => {
  let session = configured()
  const snapshot = selectFinanceReportSnapshot(session)
  session = account(session, 'Shop float', 'GBP', '-12.34')
  const first = session.records.home.retail.selectedAccountId!
  session = account(session, 'Euro till', 'EUR', '123.45')
  const scoped = withRetailRoute(session, first)
  const facts = project(scoped, 'retail_account').find(node => node.id === 'retail-account-values')!
  assert.equal(facts.presentation?.kind, 'facts')
  assert.deepEqual(facts.props?.rows, [{ labelKey: 'home.accountName', value: 'Shop float' },
    { labelKey: 'home.accountCurrency', value: 'GBP' }, { labelKey: 'home.openingBalance', value: '-£12.34' }])
  assert.deepEqual(selectFinanceReportSnapshot(scoped), snapshot)
  assert.equal(scoped.records.home.retail.currency, 'EUR')
  assert.equal(scoped.records.home.retail.accounts[first]!.opening, '-12.34')
})

test('account rejection associates only existing invalid fields and fresh reopening clears errors', () => {
  for (const [name, opening, invalid] of [['', '2.00', ['input_3614']], ['Till', 'bad', ['input_3616']],
    ['', '1.234', ['input_3614', 'input_3616']]] as [string, string, string[]][]) {
    let session = account(configured(), name, 'GBP', opening)
    assert.equal(session.records.home.retail.error?.key, 'retailAccount')
    const fields = project(session, 'retail_account_new').filter(node => node.props?.errorKey)
    assert.deepEqual(fields.map(node => node.id), invalid)
    assert.equal(Object.keys(session.records.home.retail.accounts).length, 0)
    session = command(session, 'retail_account_new', 'retail-cancel', 'retail_accounts')
    session = command(session, 'retail_accounts', 'button_3632', 'retail_account_new')
    assert.equal(project(session, 'retail_account_new').filter(node => node.props?.errorKey).length, 0)
  }
})

test('configured empty lists explain the next step and replace that message after a committed account', () => {
  const session = configured()
  assert.equal(project(session, 'retail_accounts').find(node => node.id === 'retail-accounts-empty')?.props?.textKey,
    'home.noAccounts')
  assert.equal(project(session, 'retail_receipts').find(node => node.id === 'retail-receipts-empty')?.props?.textKey,
    'home.noReceipts')
  const saved = account(session, 'Shop float', 'GBP', '0.00')
  assert.equal(project(saved, 'retail_accounts').some(node => node.id === 'retail-accounts-empty'), false)
  assert.ok(project(saved, 'retail_accounts').some(node => node.id.startsWith('retail-account:')))
  for (const [id, key] of Object.entries({ retail_transactions: 'noTransactions', retail_invoices: 'noInvoices',
    retail_suppliers: 'noSuppliers', retail_schedules: 'noSchedules', retail_reports: 'noReports' })) {
    assert.equal(project(session, id).find(node => node.id === `retail-empty-${id}`)?.props?.textKey, `home.${key}`)
    assert.equal(project(initial(), id).some(node => node.id === `retail-empty-${id}`), false)
  }
})

test('ready receipt facts use the route-carried committed record rather than another selection or a stale draft', () => {
  let session = configured()
  const first = { ...newManualReceipt('retail-first'), status: 'Ready' as const,
    values: { ...newManualReceipt('retail-first').values, supplier: 'Parking shop', reference: 'parking.png',
      date: '2026-11-05', currency: 'GBP', category: 'Travel', total: '5.00' } }
  const second = { ...first, id: 'retail-second', values: { ...first.values, supplier: 'Other shop', total: '99.00' } }
  const domain = session.records.home.retail.receipts
  session = updateRetail(session, { receipts: { ...domain, byId: { [first.id]: first, [second.id]: second },
    selectedId: second.id, drafts: { [first.id]: { values: { ...first.values, total: '999.00' }, errors: {} } } } })
  const scoped = withRetailRoute(session, undefined, first.id)
  const facts = project(scoped, 'retail_receipt_ready').find(node => node.id === 'retail-receipt-values')!
  assert.equal(facts.presentation?.kind, 'facts')
  assert.deepEqual(facts.props?.rows, [{ labelKey: 'home.supplier', value: 'Parking shop' },
    { labelKey: 'home.date', value: '2026-11-05' }, { labelKey: 'home.category', value: 'Travel' },
    { labelKey: 'home.currency', value: 'GBP' }, { labelKey: 'home.total', value: '£5.00' }])
  assert.equal(session.records.home.retail.receipts.selectedId, second.id)
})

test('overview metric composition retains its decisions and does not mutate committed choices or reports', () => {
  const session = initial(), before = structuredClone(session)
  const metrics = project(session, 'overview').find(node => node.id === 'home-decisions')!
  assert.equal(metrics.component, 'row')
  assert.deepEqual(metrics.children?.map(node => node.interaction?.[0]?.targetRoute),
    ['review_queue', 'reconcile', 'invoices', 'payables'])
  assert.deepEqual(session, before)
})
