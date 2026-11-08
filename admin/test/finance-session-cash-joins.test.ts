import { creditedInvoiceFixture } from './support/finance-credit-fixture'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financeMovement, financeMovements, selectLedgerMovement, accountBalanceMinor,
  commitLedgerMovement } from '../src/components/features/finance/ledger-model'
import { additionalLedgerMovement } from '../src/components/features/finance/ledger-record'
import { ledgerMovementForScreen } from '../src/components/features/finance/ledger-identity'
import { associateReceiptMovement, getReceipt, putReceipt, updateReceiptDomain } from '../src/components/features/finance/receipt-model'
import { receiptNavigationPath, withReceiptRoute } from '../src/components/features/finance/receipt-route'
import { settlements, movementAllocationBalance } from '../src/components/features/finance/business-model'
import { commitSettlement } from '../src/components/features/finance/business-settlement'
import { presentFinanceList } from '../src/components/features/finance/finance-search'
import { financeRecordNodes } from '../src/components/features/finance/finance-collections'
import { discardCashTask, returnedFromCashTask } from '../src/components/features/finance/cash-handoff'
import { receiptIdForScreen } from '../src/components/features/finance/receipt-editor'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const projected = (session: FinanceSession, screen: string) => projectFinanceRecords(screens[screen]!, screen, session)
const act = (session: FinanceSession, screen: string, nodeId: string, target?: string) => {
  const node = nodes([...projected(session, screen).content, ...projected(session, screen).context])
    .find(item => item.id === nodeId)
  return applyFinanceCommand(session, { screen, nodeId,
    actions: node?.interaction ?? (target ? [{ type: 'navigation', targetRoute: target }] : []) })
}
const fields = (session: FinanceSession, screen: string, values: Record<string, string>): FinanceSession => ({
  ...session,
  fields: { ...session.fields, ...Object.fromEntries(Object.entries(values)
    .map(([key, value]) => [`${screen}:${key}`, value])) } })
const readyUnlinked = (id = 'office'): FinanceSession => {
  const session = initial(), receipt = getReceipt(session, id)!
  return updateReceiptDomain(putReceipt(session, { ...receipt, status: 'Ready', movementId: undefined }), { selectedId: id })
}
const imported = (session: FinanceSession) => additionalLedgerMovement(session, { id: 'unrelated-import',
  payee: 'Different vendor', date: '2026-11-06', reference: 'IMP', account: 'Main account', accountId: 'main',
  amount: '-60.00', currency: 'GBP', category: 'Travel', kind: 'expense', importId: 'batch-other' })

test('C02-009: create uses the selected EUR receipt, active account, committed values and one cash identity', () => {
  let session = selectLedgerMovement(imported(readyUnlinked('eurotrain')), 'unrelated-import')
  const before = financeMovements(session).length, gbp = accountBalanceMinor(session, 'main')
  const original = structuredClone(getReceipt(session, 'eurotrain'))
  session = act(session, 'receipt_fx_ready', 'cash-receipt-create').session
  assert.equal(session.fields['transaction_new:input_618'], 'Eurotrain')
  assert.equal(session.fields['transaction_new:input_621'], '49.00')
  assert.equal(session.fields['transaction_new:select_619'], 'Euro account · EUR')
  session = act(session, 'transaction_new', 'button_634').session
  const cash = financeMovement(session, session.records.ledger.selectedMovementId)!
  assert.deepEqual([cash.payee, cash.amount, cash.currency, cash.reference], ['Eurotrain', '-49.00', 'EUR', 'ET-432'])
  assert.equal(getReceipt(session, 'eurotrain')?.movementId, cash.id)
  assert.deepEqual(getReceipt(session, 'eurotrain')?.sources, original?.sources)
  assert.equal(financeMovements(session).length, before + 1)
  assert.equal(accountBalanceMinor(session, 'main'), gbp)
  assert.equal(session.records.receipts.movementTask, undefined)
  assert.deepEqual(act(session, 'transaction_new', 'button_634').session.records.movements, session.records.movements)
})

test('C07-002: unsaved evidence unlink, choose, attachment and Cancel cannot mutate existing cash or its evidence', () => {
  let session = act(initial(), 'transactions', 'new-transaction', 'transaction_new').session
  const before = session.records.movements, office = getReceipt(session, 'office')!
  session = act(session, 'transaction_new', 'button_3408').session
  session = act(session, 'new_transaction_evidence', 'button_3393').session
  session = act(session, 'new_transaction_evidence_pick', 'cash-evidence-pick:harbour').session
  assert.equal(session.records.receipts.movementTask?.evidenceReceiptId, 'harbour')
  assert.equal(getReceipt(session, 'office')?.movementId, office.movementId)
  assert.equal(getReceipt(session, 'harbour')?.movementId, 'harbour')
  session = fields(session, 'transaction_new', { input_621: '666.00' })
  session = fields(session, 'invoice_new', { unrelated: 'Keep this' })
  session = act(session, 'transaction_new', 'cash-task-cancel').session
  assert.equal(session.records.receipts.movementTask, undefined)
  assert.equal(session.fields['transaction_new:input_621'], undefined)
  assert.equal(session.fields['invoice_new:unrelated'], 'Keep this')
  assert.deepEqual(session.records.movements, before)
})

test('C04-006: choosing after an unrelated import retains the exact reviewed movement until confirmation', () => {
  let session = selectLedgerMovement(imported(readyUnlinked()), 'unrelated-import')
  const before = session.records.movements
  session = act(session, 'receipt_ready_unlinked', 'button_352').session
  session = act(session, 'receipt_match', 'button_534').session
  session = act(session, 'transactions', 'movement-office').session
  assert.equal(session.records.receipts.movementTask?.selectedMovementId, 'office')
  assert.equal(getReceipt(session, 'office')?.movementId, undefined)
  session = act(session, 'receipt_match_confirm', 'button_539').session
  assert.equal(getReceipt(session, 'office')?.movementId, 'office')
  assert.equal(session.records.ledger.selectedMovementId, 'office')
  assert.deepEqual(session.records.movements, before)
  session = selectLedgerMovement(session, 'unrelated-import')
  session = act(session, 'receipt_ready_linked', 'section_1794').session
  assert.equal(session.records.ledger.selectedMovementId, 'office')
  assert.equal(ledgerMovementForScreen(session, 'transaction')?.id, 'office')
})

test('choose cancellation, missing records, tombstones and currency mismatch never use ambient cash', () => {
  let session = act(readyUnlinked(), 'receipt_ready_unlinked', 'button_352').session
  session = act(session, 'receipt_match', 'movement-harbour').session
  session = act(session, 'receipt_match_confirm', 'button_540').session
  assert.equal(session.records.receipts.movementTask?.selectedMovementId, 'harbour')
  const cancelled = act(session, 'receipt_match', 'cash-task-cancel', 'receipt_ready_unlinked').session
  assert.equal(cancelled.records.receipts.movementTask, undefined)
  assert.equal(getReceipt(cancelled, 'office')?.movementId, undefined)
  const dead = commitLedgerMovement(session, { ...financeMovement(session, 'harbour')!, deleted: true })
  assert.equal(act(dead, 'receipt_match_confirm', 'button_539').destination, 'receipt_match')
  assert.equal(associateReceiptMovement(dead, 'office', 'harbour'), dead)
  assert.equal(associateReceiptMovement(dead, 'office', 'missing'), dead)
  session = act(readyUnlinked('eurotrain'), 'receipt_fx_ready', 'cash-receipt-choose').session
  assert.ok(!JSON.stringify(projected(session, 'receipt_match')).includes('movement-office'))
})

test('receipt task Back discards its draft; invalid input and archived accounts preserve recoverable task', () => {
  let session = act(readyUnlinked(), 'receipt_ready_unlinked', 'button_353').session
  const before = session.records.movements
  session = fields(session, 'transaction_new', { input_621: 'NaN' })
  assert.equal(act(session, 'transaction_new', 'button_634').destination, 'transaction_new')
  session.records.ledger.accounts.main!.archived = true
  session = fields(session, 'transaction_new', { input_621: '88.00' })
  assert.equal(act(session, 'transaction_new', 'button_634').session.records.ledger.error?.key, 'account')
  const result = act(session, 'transaction_new', 'button_6230')
  assert.equal(result.destination, 'receipt_ready_unlinked')
  assert.equal(result.session.records.receipts.movementTask, undefined)
  assert.deepEqual(result.session.records.movements, before)
})

test('movement query restores its identity and missing/deleted route identities cannot show OfficeLab', () => {
  const session = withReceiptRoute(imported(initial()), undefined, 'unrelated-import')
  assert.match(receiptNavigationPath('transaction_history', session), /movement=unrelated-import/)
  assert.equal(ledgerMovementForScreen(session, 'transaction_history')?.reference, 'IMP')
  assert.equal(resolveFinanceDestination('transaction', withReceiptRoute(session, undefined, 'missing')), 'transactions')
})

test('C18-009: historical rent uses actual seed cash; generated list excludes unrelated movement and retains return', () => {
  let session = selectLedgerMovement(imported(initial()), 'unrelated-import')
  session = act(session, 'schedule', 'button_1157').session
  const screen = projected(session, 'transactions')
  assert.deepEqual(financeRecordNodes(screen, session.state).map(node => node.id), ['movement-rent'])
  session = act(session, 'transactions', 'movement-rent').session
  assert.equal(session.records.ledger.selectedMovementId, 'rent')
  session = selectLedgerMovement(session, 'unrelated-import')
  session = act(session, 'software_missed_saved', 'finance-occurrence-movement').session
  assert.equal(session.records.ledger.selectedMovementId, 'rent')
  assert.equal(session.records.ledger.taskOrigin?.kind, 'schedule')
  assert.match(receiptNavigationPath('transactions', session), /schedule=rent/)
  const labels = { empty: 'None', clear: 'Clear', count: String }
  const view = presentFinanceList(screen, 'transactions', session, screens, labels)
  assert.equal(view.pagination?.total, 1)
})

test('C16-008: active replacement and EUR account choices create once and confirmation rechecks archival', () => {
  let session = initial()
  session.records.ledger.accounts.main!.archived = true
  session = act(session, 'payment_new_013', 'button_2774').session
  assert.equal(session.records.business.settlement?.accountId, 'card')
  session.records.ledger.accounts.card!.archived = true
  const before = session.records.movements
  session = act(session, 'payment_review_013', 'button_2929').session
  assert.equal(session.records.business.error, 'account')
  assert.deepEqual(session.records.movements, before)
  const eur = initial()
  eur.records.business.invoices.inv015.currency = 'EUR'
  eur.records.business.invoices.inv015.status = 'issued'
  const mainBefore = accountBalanceMinor(eur, 'main')
  const paid = commitSettlement(eur, { id: 'eur-join', recordId: 'inv015', amount: '10.00', date: '2026-11-07',
    account: 'Euro account', accountId: 'eur', currency: 'EUR', kind: 'payment' })
  assert.equal(paid.records.business.error, undefined)
  assert.equal(financeMovement(paid, 'eur-join')?.currency, 'EUR')
  assert.equal(accountBalanceMinor(paid, 'main'), mainBefore)
  assert.deepEqual(commitSettlement(paid, paid.records.business.settlement!).records.movements, paid.records.movements)
})

test('C16-003: allocation guards block undersized cash and deletion; explicit unlink permits retirement', () => {
  let session = selectLedgerMovement(initial(), 'oak014')
  session = fields(session, 'transaction_edit', { input_638: '400.00' })
  assert.equal(act(session, 'transaction_edit', 'button_645').session.records.ledger.error?.key, 'allocations')
  assert.equal(financeMovement(session, 'oak014')?.amount, '450.00')
  assert.equal(act(session, 'transaction_delete', 'button_650').session.records.ledger.error?.key, 'allocations')
  session = act(session, 'transaction_delete', 'cash-allocation-open:inv014-original').session
  session = act(session, 'invoice_payment', 'finance-unlink-invoice-payment', 'invoice_payment').session
  assert.equal(settlements(session, 'inv014').paid, 0)
  session = act(session, 'invoice_payment', 'cash-delete').session
  session = act(session, 'transaction_delete', 'button_650').session
  assert.equal(financeMovement(session, 'oak014'), undefined)
  assert.equal(movementAllocationBalance(session, 'oak014').allocated, 0)
  const relink = act(session, 'invoice_payment', 'finance-relink-invoice-payment', 'invoice_payment').session
  assert.equal(relink.records.business.error, 'settlement')
  assert.equal(settlements(relink, 'inv014').paid, 0)
})

test('C10-007: calendar/tag payment aliases share allocation readback, correction controls and refund linkage', () => {
  let session = act(initial(), 'invoice_payment', 'finance-unlink-invoice-payment', 'invoice_payment').session
  assert.match(JSON.stringify(projected(session, 'calendar_invoice_payment')), /Unallocated/)
  assert.ok(nodes(projected(session, 'calendar_invoice_payment').content).some(node => node.id === 'cash-delete'))
  session = act(session, 'refund', 'button_704').session
  assert.ok(!nodes(projected(session, 'calendar_refund').content).some(node => node.id === 'button_704'))
})

test('C06-006/C16-002: reviewed later correction retains original/statement/evidence and commits derived difference once', () => {
  let session = act(initial(), 'reconcile_match', 'button_2652').session
  session = act(session, 'reconcile_ready', 'button_869').session
  assert.equal(session.records.ledger.statements['statement-november']?.status, 'complete')
  const original = structuredClone(financeMovement(session, 'office'))
  const statement = structuredClone(session.records.ledger.statements['statement-november'])
  const sources = structuredClone(getReceipt(session, 'office')?.sources)
  session = act(session, 'locked_transaction', 'button_898').session
  session = fields(session, 'expense_correction', { input_3227: '2026-11-09', input_3228: '110.00', input_3229: 'Correct by ten' })
  session = act(session, 'expense_correction', 'button_3231').session
  assert.equal(session.records.ledger.correctionReview?.correctedTotal, '110.00')
  session = fields(session, 'expense_correction', { input_3228: '999.00' })
  session = act(session, 'expense_correction_review', 'button_3234').session
  const correction = Object.values(session.records.ledger.corrections)[0]!
  assert.equal(financeMovement(session, correction.movementId)?.amount, '10.00')
  assert.equal(financeMovement(session, correction.movementId)?.date, '2026-11-09')
  assert.deepEqual(financeMovement(session, 'office'), original)
  assert.deepEqual(session.records.ledger.statements['statement-november'], statement)
  assert.deepEqual(getReceipt(session, 'office')?.sources, sources)
  assert.deepEqual(act(session, 'expense_correction_review', 'button_3234').session.records.movements, session.records.movements)
  assert.equal(act(session, 'expense_correction_done', 'button_12000').destination, 'transaction')
  assert.match(JSON.stringify(projected(session, 'transaction_history')), /Correct by ten/)
  const opened = act(session, 'transaction', `cash-correction-open:${correction.id}`).session
  assert.equal(opened.records.ledger.selectedMovementId, correction.movementId)
  assert.equal(act(opened, 'transaction', 'cash-correction-original').session.records.ledger.selectedMovementId, 'office')
})

test('later correction validates date/reason/amount and Cancel cannot commit; stale original cannot confirm', () => {
  let session = act(initial(), 'locked_transaction', 'button_898').session
  session = fields(session, 'expense_correction', { input_3227: '2026-02-30', input_3228: '100.00', input_3229: 'Reason' })
  assert.equal(act(session, 'expense_correction', 'button_3231').destination, 'expense_correction')
  session = fields(session, 'expense_correction', { input_3227: '2026-11-09' })
  session = act(session, 'expense_correction', 'button_3231').session
  const before = session.records.movements
  const cancelled = act(session, 'expense_correction', 'cancel', 'transaction').session
  assert.deepEqual(cancelled.records.movements, before)
  session = commitLedgerMovement(session, { ...financeMovement(session, 'office')!, amount: '-119.00' })
  assert.equal(act(session, 'expense_correction_review', 'button_3234').destination, 'expense_correction')
})

test('deleted receipt owners, deleted submissions and foreign-currency accounts cannot commit a receipt task', () => {
  let session = act(readyUnlinked(), 'receipt_ready_unlinked', 'button_353').session
  const receipt = getReceipt(session, 'office')!, before = session.records.movements
  const deleted = putReceipt(session, { ...receipt, status: 'Deleted', movementId: undefined })
  assert.equal(act(deleted, 'transaction_new', 'button_634').destination, 'transaction_new')
  assert.deepEqual(act(deleted, 'transaction_new', 'button_634').session.records.movements, before)
  const foreign = fields(session, 'transaction_new', { select_619: 'Euro account · EUR' })
  assert.equal(act(foreign, 'transaction_new', 'button_634').session.records.ledger.error?.key, 'account')
  session = act(session, 'transaction_new', 'button_634').session
  const id = session.records.ledger.selectedMovementId
  session = commitLedgerMovement(session, { ...financeMovement(session, id)!, deleted: true })
  const replay = act(session, 'transaction_new', 'button_634').session
  assert.equal(financeMovement(replay, id), undefined)
  assert.equal(financeMovements(replay).filter(item => item.id === id).length, 0)
})

test('reallocation frees only the reviewed amount and cannot detach cash supporting a retained refund', () => {
  let session = initial()
  session.records.business.selectedAllocation = 'inv014-original'
  session = fields(session, 'invoice_payment', { 'business-allocation-target': 'inv013', 'business-allocation-amount': '200.00' })
  session = act(session, 'invoice_payment', 'finance-reallocate-payment', 'invoice_payment').session
  assert.equal(settlements(session, 'inv013').paid, 20000)
  assert.equal(settlements(session, 'inv014').paid, 0)
  assert.equal(movementAllocationBalance(session, 'oak014').unallocated, 25000)
  assert.equal(financeMovement(session, 'oak014')?.amount, '450.00')
  const refunded = creditedInvoiceFixture(initial(), 120000)
  refunded.records.business.allocations.refunded = { id: 'refunded', recordId: 'inv014', kind: 'refund',
    movementId: 'oak-refund450', amount: 45000, linked: true }
  const result = act(refunded, 'invoice_payment', 'finance-unlink-invoice-payment', 'invoice_payment').session
  assert.equal(result.records.business.error, 'settlement')
  assert.equal(result.records.business.allocations['inv014-original']?.linked, true)
})

test('EUR correction remains on its original account and retained correction cash cannot be silently edited or deleted', () => {
  let session = selectLedgerMovement(initial(), 'eur-cloud')
  session = commitLedgerMovement(session, { ...financeMovement(session, 'eur-cloud')!, importId: 'original-batch' })
  session = act(session, 'locked_transaction', 'button_898').session
  session = fields(session, 'expense_correction', { input_3227: '2026-11-09', input_3228: '20.00', input_3229: 'EUR adjustment' })
  session = act(session, 'expense_correction', 'button_3231').session
  session = act(session, 'expense_correction_review', 'button_3234').session
  const correction = Object.values(session.records.ledger.corrections)[0]!
  const movement = financeMovement(session, correction.movementId)!
  assert.deepEqual([movement.amount, movement.currency, movement.accountId], ['9.00', 'EUR', 'eur'])
  assert.equal(movement.importId, undefined)
  assert.equal(financeMovement(session, 'eur-cloud')?.importId, 'original-batch')
  for (const next of [{ ...movement, deleted: true }, { ...movement, amount: '11.00' }]) {
    const rejected = commitLedgerMovement(session, next)
    assert.deepEqual(rejected.records.movements, session.records.movements)
    assert.equal(rejected.records.ledger.mutationIssue?.key, 'allocations')
  }
})

test('credit-note handoff creates a positive expense refund and keeps its source identity', () => {
  let session = readyUnlinked(), receipt = getReceipt(session, 'office')!
  session = putReceipt(session, { ...receipt, values: { ...receipt.values, type: 'Credit note', total: '12.00' } })
  session = act(session, 'receipt_ready_unlinked', 'button_353').session
  assert.equal(session.fields['transaction_new:select_617'], 'Refund')
  session = act(session, 'transaction_new', 'button_634').session
  const movement = financeMovement(session, session.records.ledger.selectedMovementId)!
  assert.deepEqual([movement.amount, movement.kind, movement.category], ['12.00', 'refund', 'Office supplies'])
  assert.equal(getReceipt(session, receipt.id)?.movementId, movement.id)
  assert.deepEqual(getReceipt(session, receipt.id)?.sources, receipt.sources)
})

test('cash retirement unlinks only its receipt edges and committed movement arrays are snapshots', () => {
  let session = initial()
  const original = financeMovement(session, 'office')!
  session = commitLedgerMovement(session, { ...original, deleted: true })
  assert.equal(getReceipt(session, 'office')?.movementId, undefined)
  assert.equal(getReceipt(session, 'harbour')?.movementId, 'harbour')
  assert.deepEqual(getReceipt(session, 'office')?.sources, initial().records.receipts.byId.office?.sources)
  const splits = [{ amount: '50.00', category: 'Travel' }]
  session = additionalLedgerMovement(session, { ...original, id: 'snapshot', amount: '-50.00', splits })
  splits[0]!.amount = '999.00'
  assert.equal(financeMovement(session, 'snapshot')?.splits?.[0]?.amount, '50.00')
})

test('Cancel and navigation retirement reject stale Save while an explicit fresh task can commit', () => {
  let session = act(readyUnlinked(), 'receipt_ready_unlinked', 'button_353').session
  const id = session.records.receipts.movementTask!.draftId!, before = session.records.movements
  assert.equal(returnedFromCashTask(session, 'receipt_ready_unlinked'), true)
  assert.equal(returnedFromCashTask(session, 'receipt_ready'), false)
  session = discardCashTask(session)
  assert.ok(session.records.ledger.cancelledDraftIds.includes(id))
  assert.equal(act(session, 'transaction_new', 'button_634').destination, 'transaction_new')
  assert.deepEqual(act(session, 'transaction_new', 'button_634').session.records.movements, before)
  session = act(session, 'receipt_ready_unlinked', 'button_353').session
  assert.notEqual(session.records.receipts.movementTask!.draftId, id)
  session = act(session, 'transaction_new', 'button_634').session
  assert.equal(financeMovements(session).length, financeMovements(readyUnlinked()).length + 1)
})

test('schedule query and deleted occurrence readback never fall back to an unrelated cash entry', () => {
  let session = act(initial(), 'schedule', 'button_1157').session
  const path = receiptNavigationPath('transactions?page=2&limit=1', session)
  assert.match(path, /page=2/)
  assert.match(path, /schedule=rent/)
  assert.match(receiptNavigationPath('transaction?movement=office', selectLedgerMovement(session, 'harbour')), /movement=office/)
  session = commitLedgerMovement(session, { ...financeMovement(session, 'rent')!, deleted: true })
  const detail = projected(session, 'software_missed_saved')
  assert.ok(!nodes(detail.content).some(node => node.id === 'finance-occurrence-movement'))
  const result = applyFinanceCommand(session, { screen: 'software_missed_saved', nodeId: 'stale-view',
    actions: [{ type: 'navigation', targetRoute: 'transaction' }] })
  assert.equal(result.destination, 'transactions')
  assert.ok(!financeRecordNodes(projected(session, 'transactions'), session.state).length)
})

test('multiple evidence sources keep explicit receipt identity; deleted sources cannot select a surviving sibling', () => {
  let session = selectLedgerMovement(associateReceiptMovement(initial(), 'office', 'harbour'), 'harbour')
  session = act(session, 'transaction_evidence', 'receipt-target:harbour').session
  assert.equal(receiptIdForScreen('evidence_view', session), 'harbour')
  assert.match(receiptNavigationPath('evidence_view', session), /receipt=harbour/)
  assert.equal(receiptIdForScreen('evidence_view', withReceiptRoute(session, 'office', 'harbour')), 'office')
  const unlinked = act(session, 'transaction_evidence', 'cash-evidence-unlink:harbour').session
  assert.equal(getReceipt(unlinked, 'harbour')?.movementId, undefined)
  assert.equal(getReceipt(unlinked, 'office')?.movementId, 'harbour')
  session = putReceipt(session, { ...getReceipt(session, 'harbour')!, status: 'Deleted', movementId: undefined })
  assert.equal(resolveFinanceDestination('evidence_view', session), 'receipt_deleted')
})

test('GBP/EUR allocations use integer cash capacity for a 0.29 payment', () => {
  for (const currency of ['GBP', 'EUR']) {
    let session = initial()
    const recordId = currency === 'EUR' ? 'inv015' : 'inv013', accountId = currency === 'EUR' ? 'eur' : 'main'
    session.records.business.invoices[recordId].status = 'issued'
    session.records.business.invoices[recordId].currency = currency
    const account = session.records.ledger.accounts[accountId]!
    session = additionalLedgerMovement(session, { id: `penny-${currency}`, amount: '0.29', currency, kind: 'income',
      accountId, account: account.name, category: 'Client income', payee: 'Customer', reference: 'PENNY', date: '2026-11-07' })
    const before = session.records.movements
    session = commitSettlement(session, { id: `penny-allocation-${currency}`, recordId, amount: '0.29', date: '2026-11-07',
      currency, accountId, account: account.name, kind: 'payment', movementId: `penny-${currency}` })
    assert.equal(session.records.business.error, undefined)
    assert.equal(movementAllocationBalance(session, `penny-${currency}`).allocated, 29)
    assert.deepEqual(session.records.movements, before)
  }
})

test('refund allocation recovery targets the credit note and never the ambient invoice payment', () => {
  let session = act(initial(), 'refund', 'button_704').session
  const cash = financeMovement(session, 'office-refund')!
  session.records.business.selectedAllocation = 'inv014-original'
  const blocked = selectLedgerMovement(session, cash.id)
  assert.equal(act(blocked, 'transaction_delete', 'button_650').session.records.ledger.error?.key, 'allocations')
  session = act(session, 'calendar_refund', 'finance-unlink-supplier-payment', 'calendar_refund').session
  assert.equal(session.records.business.allocations['office-refund-link']?.linked, false)
  assert.equal(session.records.business.allocations['inv014-original']?.linked, true)
  assert.deepEqual(financeMovement(session, cash.id), cash)
  session = act(session, 'refund', 'finance-relink-supplier-payment', 'refund').session
  assert.equal(session.records.business.error, undefined)
  assert.equal(session.records.business.allocations['office-refund-link']?.linked, true)
})

test('import Undo preserves cash linked through the canonical receipt association', () => {
  let session = imported(readyUnlinked())
  const row = financeMovement(session, 'unrelated-import')!
  session.records.ledger.imports['batch-other'] = { id: 'batch-other', source: 'statement.csv', accountId: 'main',
    status: 'committed', rows: [structuredClone(row)], movementIds: [row.id], removedIds: [],
    resultRoute: 'import_result', mapping: {}, exclusions: [] }
  session.records.ledger.selectedImportId = 'batch-other'
  session = act(session, 'receipt_ready_unlinked', 'button_352').session
  session = act(session, 'receipt_match', `movement-${row.id}`).session
  session = act(session, 'receipt_match_confirm', 'button_539').session
  assert.equal(getReceipt(session, 'office')?.movementId, row.id)
  const review = nodes(projected(session, 'import_undo').content)
  assert.equal(review.find(node => node.id === 'button_1294')?.props?.label, 'Remove 0 unchanged entries')
  assert.ok(review.some(node => node.id === 'ledger-retained-import'))
  session = act(session, 'import_undo', 'button_1294').session
  assert.deepEqual(financeMovement(session, row.id), row)
  assert.equal(getReceipt(session, 'office')?.movementId, row.id)
  assert.deepEqual(session.records.ledger.imports['batch-other']?.removedIds, [])
})

test('evidence pickers retain shared chrome and show each canonical receipt once', () => {
  for (const id of ['new_transaction_evidence_pick', 'transaction_evidence_pick']) {
    const screen = projected(initial(), id), candidates = nodes(screen.content)
    assert.equal(screen.content[0]?.component, 'row')
    assert.equal(candidates.find(node => node.component === 'heading')?.props?.textKey, 'intakeFiles.receiptEvidence')
    assert.ok(!candidates.some(node => node.id === 'section_3400'))
    assert.equal(candidates.filter(node => node.id === `${id.startsWith('new_')
      ? 'cash-evidence-pick:' : 'cash-existing-evidence-pick:'}office`).length, 1)
    assert.match(JSON.stringify(candidates.find(node => node.id.endsWith(':office-email'))), /OfficeLab-email\.pdf/)
    assert.ok(candidates.some(node => node.id === 'button_3401'))
  }
})
