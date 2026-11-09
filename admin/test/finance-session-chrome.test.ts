import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { financeMenuModel } from '../src/components/features/finance/finance-menu'
import { financePageIcon } from '../src/components/features/finance/finance-navigation'
import { financeHeaderAction, financeHeaderAssistant } from '../src/components/features/finance/finance-header'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { boundProps, type MockNode, type MockScreen } from '../src/components/features/finance/mock-types'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { financeAuthoredScreen } from '../src/components/features/finance/finance-presentation-copy'
import { setBusinessField } from '../src/components/features/finance/business-record'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const desktop = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const mobile = JSON.parse(readFileSync(new URL('mobile.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ records: initialFinanceRecords(), fields: {}, savedFields: {},
  state: { ...defaults }, epoch: 0, menuScreen: 'overview' })
const rows = (screen: string, menu = screen, frame: 'aside' | 'pane' = 'aside') =>
  financeMenuModel(screen, menu, key => key, 'Clients', frame).groups[0]!.items.items!

test('one flat scenario model preserves every authored destination without duplicate read-only addresses', () => {
  assert.equal(rows('finance_menu').length, 9)
  assert.equal(rows('retail_menu', 'retail_menu', 'pane').length, 8)
  assert.equal(rows('retail_menu').length, 9)
  assert.equal(rows('retail_menu')[0]!.id, 'overview')
  assert.deepEqual(rows('readonly_menu').map(item => 'to' in item ? item.to : undefined),
    ['/finance/readonly_finance', '/finance/readonly_receipts'])
  assert.deepEqual(rows('access_lost').map(item => 'to' in item ? item.to : undefined), ['/finance/clients_finance_off'])
  assert.deepEqual(rows('retail_receipt_review', 'retail_menu').map(item => item.id),
    ['overview', 'receipts', 'transactions', 'accounts', 'invoices', 'suppliers', 'schedules', 'reports', 'preferences'])
  assert.ok(rows('retail_reports', 'retail_menu').every(item => 'to' in item && item.to?.includes('retail_')))
})

test('header entity marks and action semantics do not depend on translated labels', () => {
  for (const [screen, icon] of Object.entries({ bulk_category: 'fileText', ready_queue: 'fileText',
    review_queue: 'fileText', unsaved_receipt: 'fileText', readonly_source: 'fileText',
    retail_receipt_review: 'fileText', retail_reports: 'barChart', retail_invoices: 'fileSpreadsheet',
    clients_customer: 'contacts', old_cash_account: 'credits', retail_schedules: 'calendarClock' })) {
    assert.equal(financePageIcon(screen), icon, screen)
  }
  assert.deepEqual(financeHeaderAction({ id: 'button_5136', component: 'button', props: { label: 'Anything' } }),
    { icon: 'cloudUpload', labelKey: 'addReceipts' })
  const original = { id: 'receipt-original-open:office:office-original', component: 'button' }
  assert.equal(financeHeaderAction(original).icon, 'eye')
  assert.equal(financeHeaderAction({ id: 'promoted-source-control', component: 'button',
    props: { labelKey: 'intakeFiles.viewOriginal' } }).icon, 'eye')
  assert.equal(financeHeaderAction({ id: 'owner-edit-action', component: 'button', headerAction: 'edit' }).icon, 'pencil')
  assert.equal(financeHeaderAction({ id: 'receipt-original-download', component: 'button' }).icon, 'download')
  assert.ok(financeHeaderAssistant({ id: 'source-ask', component: 'button', interaction: [
    { type: 'set_state', stateKey: 'finance_task', value: 'Ask agent' }] }))
})

const announcements = new RegExp('\\b(mock|prototype|wireframe|sample|fictional|test|review-only)\\b'
  + '|recovery example|production shared', 'i')
const strings = (value: unknown): string[] => {
  if (typeof value === 'string') {
    if (!value.startsWith('data:image/svg+xml')) return [value]
    const comma = value.indexOf(',')
    const svg = value.slice(0, comma).includes(';base64') ? Buffer.from(value.slice(comma + 1), 'base64').toString()
      : decodeURIComponent(value.slice(comma + 1))
    return [...svg.matchAll(/<text\b[^>]*>(.*?)<\/text>/gs)].map(match => match[1]!)
  }
  if (Array.isArray(value)) return value.flatMap(strings)
  return value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []
}
const inspect = (nodes: MockNode[], id: string, session: FinanceSession) => {
  for (const node of nodes) {
    for (const text of strings(boundProps(node, session.state))) {
      assert.equal(announcements.test(text), false, `${id}/${node.id}: ${text}`)
    }
    inspect(node.children ?? [], id, session)
  }
}

test('all 1094 presented layouts and responsive record projections omit implementation announcements and asset watermarks', () => {
  const session = initial()
  assert.equal(Object.keys(desktop).length + Object.keys(mobile).length, 1094)
  for (const source of [desktop, mobile]) for (const [id, screen] of Object.entries(source)) {
    const view = financePresentation(financeAuthoredScreen(screen))
    inspect([...view.content, ...view.help], id, session)
  }
  for (const inventory of [financeInventory(desktop), financeInventory(desktop, mobile)]) {
    for (const [id, screen] of Object.entries(inventory)) {
      const view = financePresentation(projectFinanceRecords(screen, id.replace(/^m_/, ''), session, inventory))
      inspect([...view.content, ...view.help], id, session)
    }
  }
  // Editable payment facts are business data, so repair their seed rather than filtering arbitrary customer inputs.
  assert.equal(session.records.business.settings.input_2475, 'GB 123 4567 89')
  assert.equal(session.records.business.settings.input_2477, 'Main account')
})

test('authored copy adaptation never rewrites a saved customer issuer or payment instruction', () => {
  const edit = (session: FinanceSession, id: string, value: string) =>
    setBusinessField(session, 'invoice_settings', id, value) ?? setFinanceSearch(session, 'invoice_settings', id, value)
  let session = edit(initial(), 'input_2473', 'Sample file')
  session = edit(session, 'input_2477', 'SAMPLE ACCOUNT — not payable')
  session = applyFinanceCommand(session, { screen: 'invoice_settings', nodeId: 'button_2482', actions: [] }).session
  const inventory = financeInventory(desktop)
  const view = financePresentation(projectFinanceRecords(inventory.invoice_preview!, 'invoice_preview', session, inventory))
  assert.match(JSON.stringify(view.content), /Sample file/)
  assert.match(JSON.stringify(view.content), /SAMPLE ACCOUNT — not payable/)
})
