import { selectInvoiceEditor } from '../src/components/features/finance/business-model'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { overviewOptions, overviewDefaults, selectFinanceHome } from '../src/components/features/finance/home-model'
import { editReceiptField, receiptDraftValues } from '../src/components/features/finance/receipt-editor'
import { setInvoiceField } from '../src/components/features/finance/invoice-editor'
import { invoiceTotals, settlements } from '../src/components/features/finance/business-model'
import { commitLedgerMovement, financeMovement, financeMovements } from '../src/components/features/finance/ledger-model'
import { beginFileSelection, finishFileSelection, inspectReceiptFile } from '../src/components/features/finance/receipt-files'
import { retailReceiptSession, retainRetailReceipts } from '../src/components/features/finance/retail-record'
import { receiptOriginal } from '../src/components/features/finance/receipt-source'
import { retailNavigationPath, withRetailRoute } from '../src/components/features/finance/retail-route'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const initial = (): FinanceSession => ({ records: initialFinanceRecords(), fields: {}, savedFields: {}, state: {},
  menuScreen: 'overview', epoch: 0 })
const command = (session: FinanceSession, screen: string, nodeId: string, destination: string) =>
  applyFinanceCommand(session, { screen, nodeId, actions: [{ type: 'navigation', targetRoute: destination }] })
const fields = (session: FinanceSession, screen: string, values: Record<string, string>) => Object.entries(values)
  .reduce((current, [id, value]) => setFinanceSearch(current, screen, id, value), session)
const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(item => [item, ...nodes(item.children ?? [])])
const projected = (session: FinanceSession, id: string) =>
  nodes(projectFinanceRecords(screens[id]!, id, session, screens).content)
const configured = () => command(fields(initial(), 'retail_setup', { select_1921: 'EUR' }),
  'retail_setup', 'button_1923', 'retail_configured').session
const receiptEdits = (session: FinanceSession) => {
  for (const [id, value] of Object.entries({ input_291: '', input_292: '', input_293: '126.00' })) {
    session = editReceiptField(session, 'receipt_review', id, value)!
  }
  return session
}

test('Clients retains canonical one-line draft variants, amounts, credits and cash identities', () => {
  let session = command(initial(), 'invoice_lines', 'button_2088', 'invoice_line_removed').session
  session = setInvoiceField(session, 'invoice_design_edit', 'input_3461', '450.00')!
  session = setInvoiceField(session, 'invoice_design_edit', 'input_3462', '90.00')!
  session = command(session, 'invoice_design_edit', 'button_3464', 'invoice_design_draft').session
  const rows = projected(session, 'clients_customer'), row = rows.find(item => item.id === 'business-invoice-inv015')!
  assert.equal(row.interaction?.at(-1)?.targetRoute, 'invoice_design_draft?invoice=inv015')
  assert.ok(JSON.stringify(row).includes('£540.00'))
  const before = financeMovements(session)
  session = command(fields(session, 'invoice_credit', { input_1023: '1200.00', input_1024: 'Cancelled project' }),
    'invoice_credit', 'button_1026', 'invoice_credit_review').session
  session = command(session, 'invoice_credit_review', 'button_1774', 'invoice_credited').session
  assert.equal(settlements(session, 'inv014').due, 0)
  assert.ok(JSON.stringify(projected(session, 'clients_customer')).includes('£0.00 remaining'))
  assert.deepEqual(financeMovements(session), before)
  assert.equal(resolveFinanceDestination('invoice_draft', session), 'invoice_design_draft')
  const remaining = command(initial(), 'invoice_lines', 'button_2081', 'invoice_line_removed').session
  const saved = command(remaining, 'invoice_remainder_edit', 'button_3427', 'invoice_remainder_draft').session
  assert.equal(resolveFinanceDestination('invoice_draft', saved), 'invoice_remainder_draft')
})
test('overview reads committed receipt statuses, obligations and reconciliation without extra cash', () => {
  let session = initial(), before = selectFinanceHome(session)
  assert.ok(before.report.sourceMovementIds.includes('rent'))
  assert.equal(Object.hasOwn(session.records.movements, 'rent'), false)
  session = command(session, 'receipt_review', 'button_302', 'receipt_ready_linked').session
  assert.equal(selectFinanceHome(session).receipts.length, before.receipts.length - 1)
  assert.equal(projected(session, 'overview').some(item => item.id === 'receipt-open:office'), false)
  session = command(session, 'payment_link_013', 'button_3276', 'invoice_013_paid').session
  session = command(session, 'payment_link_confirm', 'button_1886', 'invoice_paid').session
  assert.equal(selectFinanceHome(session).due.GBP, undefined)
  const after = selectFinanceHome(session).report
  const cashFacts = (report: typeof after) => ({ ...report,
    sources: report.sources.map(({ allocationIds: _allocationIds, ...source }) => source) })
  assert.deepEqual(cashFacts(after), cashFacts(before.report))
  assert.ok(after.sources.find(row => row.movementId === 'oak013-existing')?.allocationIds
    ?.includes('allocation-oak013-existing'))
  session = command(session, 'reconcile_match', 'button_2652', 'reconcile_ready').session
  session = command(session, 'reconcile_ready', 'button_869', 'statement').session
  assert.equal(selectFinanceHome(session).statements.length, 0)
  assert.equal(projected(session, 'overview').some(item => item.id === 'home-statement:statement-november'), false)
})
test('overview charts, balance, activity and missing-rate notice follow the same immutable report snapshot', () => {
  let session = initial()
  const before = selectFinanceHome(session).report
  session = commitLedgerMovement(session, { ...financeMovement(session, 'office')!, amount: '-150.00' })
  let home = selectFinanceHome(session)
  assert.equal(home.report.totals.spendingMinor, before.totals.spendingMinor + 3000)
  assert.equal(home.report.balances.find(item => item.accountId === 'main')!.minor,
    before.balances.find(item => item.accountId === 'main')!.minor - 3000)
  assert.equal(before.sources.find(item => item.movementId === 'office')!.originalAmount, '-120.00')
  session = { ...session, records: { ...session.records, rates: [
    { from: 'EUR', to: 'GBP', date: '2026-11-02', rate: '0.90', source: 'Entered rate' }] } }
  home = selectFinanceHome(session)
  assert.equal(home.report.totals.complete, true)
  assert.equal(projected(session, 'overview').some(item => item.id === 'home-rate-eur-cloud'), false)
  assert.equal(home.report.sources.find(item => item.movementId === 'eur-cloud')!.conversion!.rate, '0.90')
})
test('all eight overview choices commit, reopen, cancel and restore a default draft', () => {
  let session = initial()
  session = command(session, 'overview', 'button_1040', 'overview_customise').session
  for (const [index] of overviewOptions.entries()) session = fields(session, 'overview_customise', {
    [`checkbox_${1062 + index}`]: 'false' })
  assert.deepEqual(session.records.home.overview, overviewDefaults())
  session = command(session, 'overview_customise', 'button_1070', 'overview').session
  assert.ok(Object.values(session.records.home.overview).every(value => !value))
  assert.equal(projected(session, 'overview').some(item => item.id === 'stat_1031' || item.props?.reportChart), false)
  session = command(session, 'overview', 'button_1040', 'overview_customise').session
  session = command(session, 'overview_customise', 'button_1071', 'overview').session
  assert.deepEqual(session.records.home.overviewDraft, overviewDefaults())
  assert.ok(Object.values(session.records.home.overview).every(value => !value))
  session = command(session, 'overview_customise', 'home-overview-cancel', 'overview').session
  assert.ok(Object.values(session.records.home.overview).every(value => !value))
  session = command(session, 'overview', 'button_1040', 'overview_customise').session
  for (const [index] of overviewOptions.entries()) session = fields(session, 'overview_customise', {
    [`checkbox_${1062 + index}`]: 'true' })
  session = command(session, 'overview_customise', 'button_1070', 'overview').session
  for (const key of ['income', 'categories', 'balances', 'difference', 'activity']) {
    assert.ok(projected(session, 'overview').some(item => item.id === `home-choice-${key}`))
  }
})
test('each saved overview choice controls its own rendered decision or chart', () => {
  const owned = ['stat_1031', 'stat_1032', 'stat_1033', 'home-income-chart', 'home-category-chart',
    'home-balances', 'home-difference', 'home-activity-chart']
  for (const [selected] of overviewOptions.entries()) {
    let session = initial()
    for (const [index] of overviewOptions.entries()) session = fields(session, 'overview_customise', {
      [`checkbox_${1062 + index}`]: String(index === selected) })
    session = command(session, 'overview_customise', 'button_1070', 'overview').session
    const view = projected(session, 'overview')
    for (const [index, nodeId] of owned.entries()) {
      assert.equal(view.some(node => node.id === nodeId), index === selected,
        `${overviewOptions[selected]} controls ${nodeId}`)
    }
  }
})
test('receipt Save/switch, discard and keep editing operate on one captured receipt and preserve unrelated drafts', () => {
  let session = fields(receiptEdits(initial()), 'retail_setup', { select_1921: 'CZK' })
  const unrelated = session.records.home.retail
  const opened = command(session, 'receipt_review', 'switch', 'team_switch')
  assert.equal(opened.destination, 'team_switch')
  const kept = command(opened.session, 'team_switch', 'button_1746', 'receipt_review')
  assert.equal(receiptDraftValues('receipt_review', kept.session).total, '126.00')
  const saved = command(opened.session, 'team_switch', 'button_2412', 'team_other')
  assert.equal(saved.destination, 'team_other')
  assert.equal(saved.session.records.receipts.byId.office!.values.total, '126.00')
  assert.deepEqual(saved.session.records.home.retail, unrelated)
  const discarded = command(opened.session, 'team_switch', 'button_1747', 'team_other')
  assert.equal(receiptDraftValues('receipt_review', discarded.session).total, '120.00')
  assert.deepEqual(discarded.session.records.home.retail, unrelated)
  session = editReceiptField(initial(), 'receipt_fx', 'input_1992', '77.00')!
  session = command(session, 'receipt_fx', 'switch', 'team_switch').session
  const euro = command(session, 'team_switch', 'button_2412', 'team_other')
  assert.equal(euro.session.records.receipts.byId.eurotrain!.values.total, '77.00')
  assert.equal(euro.session.records.receipts.byId.office!.values.total, '120.00')
})
test('offline invalid Retry stays unsaved; Keep editing and valid Retry consume the same typed draft', () => {
  let session = command(receiptEdits(initial()), 'receipt_review', 'offline', 'offline').session
  session = fields(session, 'offline', { input_2407: 'bad' })
  const invalid = command(session, 'offline', 'button_2409', 'receipt_saved')
  assert.equal(invalid.destination, 'offline')
  assert.equal(invalid.session.records.receipts.byId.office!.values.total, '120.00')
  const keep = command(invalid.session, 'offline', 'button_2410', 'receipt_review')
  assert.equal(receiptDraftValues('receipt_review', keep.session).total, 'bad')
  session = fields(invalid.session, 'offline', { input_2407: '135.00' })
  const saved = command(session, 'offline', 'button_2409', 'receipt_saved')
  assert.equal(saved.destination, 'receipt_saved')
  assert.equal(saved.session.records.receipts.byId.office!.values.total, '135.00')
  assert.deepEqual(saved.session.records.movements, session.records.movements)
})
test('invoice recovery saves or discards its stable draft and preserves receipt edits', () => {
  let session = setInvoiceField(receiptEdits(initial()), 'invoice_new', 'input_937', '425.00')!
  const before = session.records.receipts
  session = command(session, 'invoice_new', 'switch', 'team_switch').session
  const saved = command(session, 'team_switch', 'button_2412', 'team_other')
  assert.equal(saved.destination, 'team_other')
  assert.equal(invoiceTotals(saved.session.records.business.invoices.inv015).total, 57000)
  assert.deepEqual(saved.session.records.receipts, before)
  const discarded = command(session, 'team_switch', 'button_1747', 'team_other')
  assert.equal(invoiceTotals(selectInvoiceEditor(discarded.session).draft).total,
    invoiceTotals(discarded.session.records.business.invoices.inv015).total)
  const offline = command(setInvoiceField(initial(), 'invoice_new', 'input_937', 'bad')!, 'invoice_new', 'offline', 'offline')
  assert.equal(command(offline.session, 'offline', 'button_2409', 'invoice_draft').destination, 'offline')
})
test('invoice offline recovery retains editable fields in both responsive inventories', () => {
  const mobile = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/mobile.json', import.meta.url),
    'utf8')) as Record<string, MockScreen>
  const session = command(setInvoiceField(initial(), 'invoice_new', 'input_937', 'bad')!,
    'invoice_new', 'failure', 'offline').session
  for (const [inventory, prefix] of [[screens, ''], [financeInventory(screens, mobile), 'm_']] as const) {
    const view = projectFinanceRecords(inventory[`${prefix}offline`]!, 'offline', session, inventory)
    assert.ok(nodes(view.content).some(node => node.id === 'input_937'), `${prefix}invoice price is editable`)
  }
})
test('Retail setup validates, retains reporting currency and Cancel leaves the saved currency alone', () => {
  assert.equal(resolveFinanceDestination('retail_configured', initial()), 'retail_setup')
  const session = configured()
  assert.equal(session.records.home.retail.currency, 'EUR')
  assert.ok(projected(session, 'retail_configured').some(item => item.props?.textValues
    && (item.props.textValues as Record<string, string>).currency === 'EUR'))
  const invalid = command(fields(session, 'retail_setup', { select_1921: 'BTC' }), 'retail_setup', 'button_1923', 'retail_configured')
  assert.equal(invalid.destination, 'retail_setup')
  const cancel = command(fields(session, 'retail_setup', { select_1921: 'CZK' }), 'retail_setup', 'retail-cancel', 'retail_preferences')
  assert.equal(cancel.session.records.home.retail.currency, 'EUR')
  const opened = command(session, 'retail_preferences', 'retail-edit-currency', 'retail_setup').session
  assert.equal(command(opened, 'retail_setup', 'retail-cancel', 'retail_empty').destination, 'retail_preferences')
})
test('Retail accounts validate names/minor units, retain original currency and create once per editor', () => {
  let session = command(configured(), 'retail_accounts', 'add', 'retail_account_new').session
  let invalid = command(fields(session, 'retail_account_new', { input_3614: ' ', input_3616: '1e3' }),
    'retail_account_new', 'button_3617', 'retail_account')
  assert.equal(invalid.destination, 'retail_account_new')
  assert.deepEqual(invalid.session.records.home.retail.accounts, {})
  session = fields(session, 'retail_account_new', { input_3614: 'Shop float', select_3615: 'GBP', input_3616: '-12.34' })
  session = command(session, 'retail_account_new', 'button_3617', 'retail_account').session
  assert.equal(session.records.home.retail.accounts['retail-account-1']!.name, 'Shop float')
  assert.ok(JSON.stringify(projected(session, 'retail_account')).includes('-£12.34'))
  session = command(session, 'retail_account_new', 'button_3617', 'retail_account').session
  assert.equal(Object.keys(session.records.home.retail.accounts).length, 1)
  assert.equal(financeMovements(session).some(row => row.accountId?.startsWith('retail-')), false)
  assert.deepEqual(session.records.ledger.accounts, initial().records.ledger.accounts)
  session = command(fields(session, 'retail_setup', { select_1921: 'CZK' }),
    'retail_setup', 'button_1923', 'retail_configured').session
  assert.equal(session.records.home.retail.currency, 'CZK')
  assert.equal(session.records.home.retail.accounts['retail-account-1']!.currency, 'GBP')
})
test('Retail record routes retain explicit identity when another local record was selected', () => {
  let session = configured()
  for (const name of ['First till', 'Second till']) {
    session = command(session, 'retail_accounts', 'add', 'retail_account_new').session
    session = command(fields(session, 'retail_account_new', { input_3614: name }),
      'retail_account_new', 'button_3617', 'retail_account').session
  }
  assert.equal(retailNavigationPath('/finance/retail_account', session), '/finance/retail_account?retailAccount=retail-account-2')
  const scoped = withRetailRoute(session, 'retail-account-1')
  assert.ok(JSON.stringify(projected(scoped, 'retail_account')).includes('First till'))
  assert.equal(session.records.home.retail.selectedAccountId, 'retail-account-2')
  assert.equal(resolveFinanceDestination('retail_account', withRetailRoute(session, 'retired')), 'retail_accounts')
})
test('authored Retail state flags cannot commit preferences, an account or a reviewed receipt', () => {
  const result = applyFinanceCommand(initial(), { screen: 'retail_setup', nodeId: 'unrelated', actions: [
    { type: 'set_state', stateKey: 'retail_setup_done', value: true },
    { type: 'set_state', stateKey: 'retail_account_created', value: true },
    { type: 'set_state', stateKey: 'retail_receipt_created', value: true },
  ] })
  assert.equal(result.session.records.home.retail.currency, undefined)
  assert.equal(result.session.state.retail_setup_done, false)
  assert.equal(result.session.state.retail_account_created, false)
  assert.equal(result.session.state.retail_receipt_created, false)
})
test('Retail file validation, exact bytes, required review and stable Ready reopen reuse the receipt domain', async () => {
  let session = configured()
  assert.equal(command(session, 'retail_capture', 'button_3622', 'retail_receipt_review').destination, 'retail_capture')
  const file = new File(['%PDF-1.4\nretained exact original'], 'shop-original.pdf', { type: 'application/pdf' })
  const scoped = beginFileSelection(retailReceiptSession(session), 'retail_capture')
  session = retainRetailReceipts(session, finishFileSelection(scoped, 'retail_capture', [await inspectReceiptFile(file, 'file-1')]))
  session = command(session, 'retail_capture', 'button_3622', 'retail_receipt_review').session
  const id = session.records.home.retail.receipts.selectedId
  assert.equal(Object.keys(session.records.home.retail.receipts.byId).length, 1)
  assert.equal(command(session, 'retail_capture', 'button_3622', 'retail_receipt_review').session.records.home.retail.receipts.selectedId, id)
  assert.equal(command(session, 'retail_receipt_review', 'button_3625', 'retail_receipt_ready').destination, 'retail_receipt_review')
  session = fields(session, 'retail_receipt_review', { 'retail-supplier': 'Shop parking', 'retail-total': '5.00' })
  const saved = command(session, 'retail_receipt_review', 'button_3625', 'retail_receipt_ready')
  assert.equal(saved.destination, 'retail_receipt_ready')
  assert.equal(resolveFinanceDestination('retail_receipt_review', saved.session), 'retail_receipt_ready')
  assert.equal(await receiptOriginal(retailReceiptSession(saved.session), 'receipt_source', screens).blob!.text(), await file.text())
  assert.equal(saved.session.records.receipts.byId.office!.values.total, '120.00')
  assert.deepEqual(saved.session.records.movements, initial().records.movements)
})
test('read-only page two remains unavailable with one restricted return and no invented download', () => {
  const session = initial(), original = receiptOriginal(session, 'readonly_source_2', screens)
  assert.equal(original.blob, undefined)
  const view = projected(session, 'readonly_source_2')
  assert.ok(view.some(item => item.id === 'receipt-original-missing'))
  assert.equal(view.some(item => item.id === 'receipt-original-download'), false)
  assert.equal(view.find(item => item.id === 'receipt-original-return')!.interaction![0]!.targetRoute, 'permission_readonly')
})
