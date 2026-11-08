import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { projectLedgerRecord, ledgerFieldValues, additionalLedgerMovement } from '../src/components/features/finance/ledger-record'
import { financeMovement, financeMovements, financeAccounts, accountBalanceMinor, ledgerMinor,
  updateLedger, commitLedgerMovement } from '../src/components/features/finance/ledger-model'
import { selectedLedgerImport } from '../src/components/features/finance/ledger-imports'
import { selectedStatement, statementDifference } from '../src/components/features/finance/ledger-reconciliation'
import { ledgerListMovements } from '../src/components/features/finance/ledger-movement-presentation'
import { presentFinanceList } from '../src/components/features/finance/finance-search'
import { financeRecordNodes } from '../src/components/features/finance/finance-collections'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults

test('card review and completion display the same retained amount and date', () => {
  let session = fields(initial(), 'card_payment', { input_2913: '337.11', input_2914: '2026-11-09' })
  assert.equal(nodes(projectLedgerRecord(screens.card_payment!, 'card_payment', session).content)
    .find(node => node.id === 'button_2916')!.props!.labelKey, 'transferReview.reviewCard')
  session = execute(session, 'card_payment', 'button_2916').session
  const table = nodes(projectLedgerRecord(screens.card_payment_review!, 'card_payment_review', session).content)
    .find(node => node.id === 'table_2917')!
  assert.equal(table.presentation?.kind, 'facts')
  assert.equal((table.props!.columns as unknown[]).length, 2)
  assert.match(JSON.stringify(table.props!.rows), /337\.11/)
  assert.match(JSON.stringify(table.props!.rows), /2026-11-09/)
  session = execute(session, 'card_payment_review', 'button_2919').session
  const result = nodes(projectLedgerRecord(screens.card_payment_recorded!, 'card_payment_recorded', session).content)
    .find(node => node.id === 'paragraph_2923')!
  assert.equal(result.props!.textKey, 'transferReview.recorded')
  assert.deepEqual(result.props!.textValues, { date: '2026-11-09', from: 'Main account · GBP', to: 'Company card · GBP',
    sent: '£337.11', received: '£337.11' })
})
const initial = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const execute = (session: FinanceSession, screen: string, nodeId: string) => {
  const projected = projectLedgerRecord(screens[screen]!, screen, session)
  const node = nodes([...projected.content, ...projected.context]).find(item => item.id === nodeId)
  return applyFinanceCommand(session, { screen, nodeId, actions: node?.interaction ?? [] })
}
const navigate = (session: FinanceSession, screen: string, destination: string) => applyFinanceCommand(session,
  { screen, actions: [{ type: 'navigation', targetRoute: destination }] }).session
const fields = (session: FinanceSession, screen: string,
  values: Record<string, string>): FinanceSession => ({ ...session,
  fields: { ...session.fields, ...Object.fromEntries(Object.entries(values)
    .map(([key, value]) => [`${screen}:${key}`, value])) } })

test('ledger accepts only finite, safe currency minor units and real dates before committing', () => {
  for (const value of ['NaN', 'Infinity', '1e9', '1.001', '', ' ', '9007199254740999']) {
    assert.equal(ledgerMinor(value), undefined)
    const session = fields(initial(), 'transaction_new', { input_621: value })
    const result = execute(session, 'transaction_new', 'button_634')
    assert.equal(result.destination, 'transaction_new')
    assert.deepEqual(result.session.records.movements, initial().records.movements)
  }
  assert.equal(ledgerMinor('1.234', 'KWD'), 1234)
  assert.equal(ledgerMinor('1.00', 'JPY'), undefined)
  assert.equal(execute(fields(initial(), 'transaction_new', { input_622: '2026-02-30' }),
    'transaction_new', 'button_634').destination, 'transaction_new')
})

test('new transactions consume all supported fields, retain identity and repeated Save creates once', () => {
  let session = fields(initial(), 'transaction_new', { select_617: 'Income', input_618: 'Příjem od klienta',
    select_619: 'Euro account · EUR', input_621: '99.25', input_622: '2026-11-06', select_624: 'Client income',
    input_625: 'PROBE-1', input_626: 'First payment', input_627: 'Studio, November' })
  session = execute(session, 'transaction_new', 'button_634').session
  const movement = financeMovement(session, session.records.ledger.selectedMovementId)!
  assert.deepEqual([movement.payee, movement.amount, movement.currency, movement.accountId, movement.date,
    movement.category, movement.reference, movement.note, movement.tags], ['Příjem od klienta', '99.25', 'EUR', 'eur',
    '2026-11-06', 'Client income', 'PROBE-1', 'First payment', 'Studio, November'])
  const repeated = execute(session, 'transaction_new', 'button_634').session
  assert.deepEqual(repeated.records.movements, session.records.movements)
  assert.ok(ledgerListMovements('account_eur', session).some(item => item.id === movement.id))
  assert.ok(ledgerListMovements('transactions_tag', session).some(item => item.id === movement.id))
})

test('new transaction type handoffs carry their explicit account, amount and date into the owning editor', () => {
  let session = fields(initial(), 'transaction_new', { select_617: 'Transfer', select_619: 'Euro account · EUR',
    input_621: '20.00', input_622: '2026-11-06' })
  let result = execute(session, 'transaction_new', 'button_634')
  assert.equal(result.destination, 'transfer_new')
  assert.equal(result.session.records.ledger.transferReview?.fromId, 'eur')
  assert.equal(result.session.records.ledger.transferReview?.sent, '20.00')
  assert.equal(result.session.records.ledger.transferReview?.date, '2026-11-06')
  assert.deepEqual(result.session.records.movements, initial().records.movements)
  session = fields(initial(), 'transaction_new', { select_617: 'Balance adjustment', select_619: 'Euro account · EUR',
    input_621: '2301.00', input_622: '2026-11-06', input_626: 'Recounted Euro balance' })
  result = execute(session, 'transaction_new', 'button_634')
  assert.equal(result.destination, 'balance_adjust')
  session = execute(result.session, 'balance_adjust', 'button_826').session
  const movement = financeMovements(session).find(item => item.kind === 'adjustment')!
  assert.equal(movement.accountId, 'eur')
  assert.equal(movement.date, '2026-11-06')
  assert.equal(movement.amount, '1.00')
  assert.equal(movement.note, 'Recounted Euro balance')
  session = execute(session, 'transaction_new', 'button_634').session
  session = execute(session, 'balance_adjust', 'button_826').session
  assert.equal(accountBalanceMinor(session, 'eur'), 230100)
  assert.equal(financeMovement(session, movement.id)?.amount, '1.00')
})

test('editing saves the chosen movement and Cancel restores its committed defaults', () => {
  let session = fields(initial(), 'transaction_edit', { input_638: '135.25', input_639: '2026-11-04',
    select_642: 'Company card · GBP', select_641: 'Travel', input_643: 'Correction', input_644: 'Studio' })
  session = execute(session, 'transaction_edit', 'button_645').session
  assert.equal(financeMovement(session, 'office')?.amount, '-135.25')
  assert.equal(financeMovement(session, 'office')?.accountId, 'card')
  session = fields(session, 'transaction_edit', { input_638: '999.00' })
  session = execute(session, 'transaction_edit', 'button_646').session
  assert.equal(ledgerFieldValues('transaction_edit', session).input_638, '135.25')
  assert.equal(session.fields['transaction_edit:input_638'], undefined)
  assert.equal(accountBalanceMinor(session, 'main'), accountBalanceMinor(initial(), 'main') + 12000)
})

test('split amounts are validated and committed only to their selected owner', () => {
  let session = fields(initial(), 'transaction_split', { input_654: '12.00', input_657: '12.60',
    select_655: 'Travel', select_658: 'Tips' })
  session = execute(session, 'transaction_split', 'button_662').session
  assert.equal(financeMovement(session, 'office')?.splits, undefined)
  assert.deepEqual(financeMovement(session, 'harbour')?.splits,
    [{ amount: '12.00', category: 'Travel' }, { amount: '12.60', category: 'Tips' }])
  session = fields(session, 'transaction_split', { input_654: '999.999' })
  assert.equal(execute(session, 'transaction_split', 'button_662').destination, 'transaction_split')
  assert.equal(financeMovement(session, 'harbour')?.splits?.[0]?.amount, '12.00')
  session = navigate(session, 'transaction_split', 'harbour_transaction')
  assert.equal(session.fields['transaction_split:input_654'], undefined)
})

test('location save/remove and scoped deletion agree with every day and tag projection', () => {
  let session = fields(initial(), 'transaction_location', { input_665: 'Berlin office' })
  const day = { ...session, state: { ...session.state, finance_day: '2', finance_day_group: '2' } }
  const rows = financeRecordNodes(projectLedgerRecord(screens.transactions_calendar_day!,
    'transactions_calendar_day', day), day.state)
  assert.ok(rows.some(node => node.id === 'movement-office'))
  assert.ok(!rows.some(node => node.id === 'movement-eur-cloud'))
  assert.equal(financeMovement(session, 'office-refund')?.kind, 'refund')
  session = execute(session, 'transaction_location', 'button_668').session
  assert.equal(financeMovement(session, 'office')?.location, 'Berlin office')
  session = execute(session, 'transaction_location', 'button_669').session
  assert.equal(financeMovement(session, 'office')?.location, '')
  session = execute(session, 'transaction_delete', 'button_650').session
  for (const id of ['transactions', 'account', 'transactions_day', 'transactions_tag', 'transactions_tag_november']) {
    assert.ok(!ledgerListMovements(id, session).some(item => item.id === 'office'))
  }
  assert.equal(resolveFinanceDestination('tag_studio_transaction', session), 'transactions')
  assert.equal(Boolean(session.state.office_deleted), false)
  const retired = financeMovement(session, 'office', true)!
  const replay = additionalLedgerMovement(session, { ...retired, deleted: false })
  assert.equal(financeMovement(replay, 'office'), undefined)
})

test('every ordinary OfficeLab doorway overrides an imported selection', () => {
  let session = execute(initial(), 'import_confirm_corrected', 'button_3247').session
  const imported = financeMovements(session).find(item => item.importId)!
  session = updateLedger(session, { selectedMovementId: imported.id })
  for (const [screen, node] of [['statement', 'movement-office'], ['import_duplicates', 'section_1265']]) {
    const next = execute(session, screen!, node!).session
    assert.equal(next.records.ledger.selectedMovementId, 'office')
  }
})

test('transfers retain reviewed amounts and currencies; drafts cannot alter the October transfer', () => {
  let session = navigate(initial(), 'transactions', 'transfer_new')
  session = fields(session, 'transfer_new', { input_680: '200.00', input_681: '220.00', input_683: '3.25', input_684: '2026-11-06' })
  session = execute(session, 'transfer_new', 'button_687').session
  const draft = session.records.ledger.transferReview!
  assert.deepEqual([draft.sent, draft.received, draft.fee, draft.date], ['200.00', '220.00', '3.25', '2026-11-06'])
  assert.equal(session.records.ledger.transfers['transfer-october']?.sent, '100.00')
  session = execute(session, 'transfer_confirm', 'button_690').session
  const committed = structuredClone(session.records.movements)
  session = execute(session, 'transfer_confirm', 'button_690').session
  assert.deepEqual(session.records.movements, committed)
  session = navigate(session, 'transfer', 'transfer_new')
  session = fields(session, 'transfer_new', { input_680: '777.00' })
  session = navigate(session, 'transfer_new', 'transactions')
  assert.equal(session.records.ledger.transfers[draft.id]?.sent, '200.00')
  assert.equal(session.records.ledger.transfers['transfer-october']?.received, '115.00')
})

test('card payments create one linked transfer and update both account balances', () => {
  let session = fields(initial(), 'card_payment', { input_2913: '50.00', input_2914: '2026-11-06' })
  session = execute(session, 'card_payment', 'button_2916').session
  session = execute(session, 'card_payment_review', 'button_2919').session
  assert.equal(accountBalanceMinor(session, 'main'), accountBalanceMinor(initial(), 'main') - 5000)
  assert.equal(accountBalanceMinor(session, 'card'), -63520)
  assert.equal(financeMovements(session).filter(item => item.transferId === session.records.ledger.selectedTransferId
    && item.kind === 'transfer').length, 2)
})

test('account creation, rename, archive and restore drive active account choices', () => {
  let session = fields(initial(), 'account_new', { input_727: 'Travel USD', select_728: 'Bank', select_730: 'USD',
    select_729: 'Business accounts', input_731: '44.50', input_732: '2026-11-02' })
  session = execute(session, 'account_new', 'button_735').session
  const id = session.records.ledger.selectedAccountId
  assert.equal(financeAccounts(session).find(item => item.id === id)?.currency, 'USD')
  assert.equal(accountBalanceMinor(session, id), 4450)
  session = fields(session, 'account_edit', { input_800: 'Travel reserve', select_801: 'None' })
  session = execute(session, 'account_edit', 'button_803').session
  assert.equal(session.records.ledger.accounts[id]?.name, 'Travel reserve')
  assert.equal(session.records.ledger.accounts[id]?.parentId, undefined)
  assert.equal(ledgerFieldValues('balance_adjust', session).input_823, '44.50')
  assert.ok(!JSON.stringify(projectLedgerRecord(screens.account_archive!, 'account_archive', session))
    .includes('One scheduled entry'))
  session = execute(session, 'account_archive_confirm', 'button_2310').session
  assert.equal(session.records.ledger.accounts[id]?.archived, true)
  assert.equal(Boolean(session.state.rent_replaced), false)
  session = execute(session, 'main_account_restore', 'button_4050').session
  assert.equal(session.records.ledger.accounts[id]?.archived, false)
  session = navigate(session, 'accounts', 'account')
  session = execute(session, 'account_archive_confirm', 'button_2310').session
  assert.equal(session.records.ledger.accounts.main?.archived, true)
  assert.equal(execute(initial(), 'account_restore', 'button_819').session.records.ledger.accounts['old-cash']?.archived, false)
  const rejected = execute(fields(session, 'transaction_new', { select_619: 'Main account · GBP' }), 'transaction_new', 'button_634')
  assert.equal(rejected.destination, 'transaction_new')
  session = execute(session, 'main_account_restore', 'button_4050').session
  assert.equal(resolveFinanceDestination('account_archived_done', session), 'account')
})

test('balance corrections retain actual delta and reason and are unaffected by canceled edits', () => {
  let session = fields(initial(), 'balance_adjust', { input_823: '12000.00', input_824: 'Counted cash' })
  session = execute(session, 'balance_adjust', 'button_826').session
  assert.equal(accountBalanceMinor(session, 'main'), 1200000)
  const adjustment = financeMovements(session).find(item => item.kind === 'adjustment')!
  assert.equal(adjustment.amount, ((1200000 - accountBalanceMinor(initial(), 'main')) / 100).toFixed(2))
  assert.equal(adjustment.note, 'Counted cash')
  session = fields(session, 'balance_adjust', { input_823: '1.00' })
  session = execute(session, 'balance_adjust', 'button_827').session
  assert.equal(accountBalanceMinor(session, 'main'), 1200000)
  assert.equal(financeMovement(session, adjustment.id)?.amount, ((1200000 - accountBalanceMinor(initial(), 'main')) / 100).toFixed(2))
})

test('income and child cash purchases consume inputs; a new doorway creates a distinct submission', () => {
  let session = fields(initial(), 'child_account_new', { input_3360: 'Petty cash', input_3363: '30.00' })
  session = execute(session, 'child_account_new', 'button_3364').session
  session = navigate(session, 'child_account', 'child_transaction_new')
  session = fields(session, 'child_transaction_new', { input_3369: 'Stationery Store', input_3370: '11.50' })
  session = execute(session, 'child_transaction_new', 'button_3372').session
  assert.equal(accountBalanceMinor(session, session.records.ledger.childAccountId!), 1850)
  assert.equal(financeMovement(session, session.records.ledger.selectedMovementId)?.date, '2026-11-05')
  assert.equal(financeMovement(session, session.records.ledger.selectedMovementId)?.category, 'Office supplies')
  session = navigate(session, 'child_account', 'child_transaction_new')
  session = execute(session, 'child_transaction_new', 'button_3372').session
  assert.equal(accountBalanceMinor(session, session.records.ledger.childAccountId!), 1050)
  session = fields(session, 'income_new', { input_2204: 'New payer', input_2205: '444.44', input_2206: '2026-11-06' })
  session = execute(session, 'income_new', 'button_2208').session
  assert.equal(financeMovement(session, session.records.ledger.selectedMovementId)?.amount, '444.44')
})

test('all import confirmation branches retain actual reviewed rows once and correction dates are consumed', () => {
  for (const [screen, button, count, currency] of [
    ['import_confirm', 'button_1273', 5, 'GBP'], ['import_confirm_corrected', 'button_3247', 6, 'GBP'],
    ['import_duplicate_included', 'button_3254', 6, 'GBP'], ['import_excluded_confirm', 'button_3484', 5, 'GBP'],
    ['import_eur', 'button_2258', 1, 'EUR'],
  ] as const) {
    let session = fields(initial(), 'import_errors', { input_1254: '2026-11-06' })
    session = execute(session, screen, button).session
    const batch = selectedLedgerImport(session)!
    assert.equal(batch.movementIds.length, count)
    assert.ok(batch.rows.every(item => item.currency === currency))
    if (count === 6 && screen === 'import_confirm_corrected') assert.equal(batch.rows.at(-1)?.date, '2026-11-06')
    assert.deepEqual(execute(session, screen, button).session.records.movements, session.records.movements)
  }
  assert.equal(execute(initial(), 'import_uncertain', 'button_1284').destination, 'import_uncertain')
})

test('import undo removes only batch members that remain unchanged and unprotected', () => {
  let session = execute(initial(), 'import_confirm', 'button_1273').session
  const batch = selectedLedgerImport(session)!, protectedId = batch.movementIds[0]!
  session = commitLedgerMovement(session, { ...financeMovement(session, protectedId)!, locked: true })
  session = execute(session, 'import_undo', 'button_1294').session
  assert.equal(selectedLedgerImport(session)?.removedIds.length, 4)
  assert.ok(financeMovement(session, protectedId))
  assert.ok(financeMovement(session, 'office'))
  const repeated = execute(session, 'import_undo', 'button_1294').session
  assert.deepEqual(repeated.records.movements, session.records.movements)
})

test('mapping snapshots save actual values and cancel does not mutate a saved mapping', () => {
  let session = fields(initial(), 'import_mapping', { select_1210: 'MM/DD/YYYY' })
  session = fields(session, 'import_template', { input_1222: 'October export' })
  session = execute(session, 'import_template', 'button_1224').session
  session = fields(session, 'import_mapping', { select_1210: 'YYYY-MM-DD' })
  session = execute(session, 'import_saved_mapping', 'ledger-mapping-October export').session
  assert.equal(session.fields['import_mapping:select_1210'], 'MM/DD/YYYY')
  session = fields(session, 'import_template', { input_1222: 'Discard this' })
  session = execute(session, 'import_template', 'button_1225').session
  assert.ok(session.records.ledger.mappings['October export'])
  assert.equal(session.records.ledger.mappings['Discard this'], undefined)
  assert.equal(session.fields['import_template:input_1222'], undefined)
})

test('reconciliation validates setup, retains completion, blocks stale edits and records reopen history', () => {
  const controls = nodes(projectLedgerRecord(screens.reconcile_match!, 'reconcile_match', initial()).content)
    .filter(node => node.component === 'checkbox')
  assert.equal(controls.length, 6)
  assert.ok(controls.some(node => node.id === 'checkbox_2646' && String(node.props?.label).startsWith('Studio rent')))
  assert.equal(execute(fields(initial(), 'reconcile', { input_829: '', input_830: 'NaN' }),
    'reconcile', 'button_834').destination, 'reconcile')
  let session = execute(initial(), 'reconcile_match', 'button_2652').session
  session = execute(session, 'reconcile_ready', 'button_869').session
  const snapshot = structuredClone(selectedStatement(session).snapshot)
  assert.equal(selectedStatement(session).status, 'complete')
  assert.equal(resolveFinanceDestination('transaction_edit', session), 'locked_transaction')
  session = fields(session, 'reconcile_match', { checkbox_2646: 'false' })
  assert.equal(statementDifference(session), 0)
  assert.equal(execute(session, 'reconcile_match', 'button_2653').destination, 'statement')
  session = fields(session, 'reconcile_reopen', { input_902: 'Correct OfficeLab to 125.00' })
  session = execute(session, 'reconcile_reopen', 'button_3237').session
  assert.equal(selectedStatement(session).history[0]?.reason, 'Correct OfficeLab to 125.00')
  assert.deepEqual(selectedStatement(session).snapshot, snapshot)
  session = fields(session, 'transaction_edit', { input_638: '125.00' })
  session = execute(session, 'transaction_edit', 'button_645').session
  assert.equal(statementDifference(session), 500)
  assert.equal(execute(session, 'reconcile_ready', 'button_869').destination, 'reconcile_match')
})

test('card and Euro statement completions retain account identity and closing values', () => {
  for (const [screen, next, finish, account] of [['reconcile_card', 'button_1856', 'button_1858', 'card'],
    ['reconcile_eur', 'button_1847', 'button_1849', 'eur']] as const) {
    let session = execute(initial(), screen, next).session
    session = execute(session, `${screen}_ready`, finish).session
    const statement = selectedStatement(session, account)
    assert.equal(statement.status, 'complete')
    assert.equal(statement.accountId, account)
  }
})

test('splitting an unsaved transaction changes no existing movement before its own Save', () => {
  let session = navigate(initial(), 'transactions', 'transaction_new')
  session = fields(session, 'transaction_new', { input_618: 'Draft supplier', input_621: '70.00' })
  session = execute(session, 'transaction_new', 'button_636').session
  session = fields(session, 'office_split', { input_654: '60.00', input_657: '10.00' })
  const savedSplit = execute(session, 'office_split', 'button_662')
  assert.equal(savedSplit.destination, 'transaction_new')
  session = savedSplit.session
  assert.deepEqual(session.records.movements, initial().records.movements)
  assert.equal(financeMovement(session, 'office')?.splits, undefined)
  session = execute(session, 'transaction_new', 'button_634').session
  assert.equal(financeMovement(session, session.records.ledger.selectedMovementId)?.splits?.[0]?.amount, '60.00')
  assert.equal(financeMovement(session, 'office')?.amount, '-120.00')
})

test('the account opening snapshot and all dated history balances use the canonical movements', () => {
  const session = initial()
  assert.equal(accountBalanceMinor(session, 'main', '2026-11-03'), 1234567)
  assert.equal(accountBalanceMinor(session, 'main', '2026-10-31'), 1287907)
  const next = fields(session, 'account_new', { input_727: 'Dated cash', input_731: '40.00', input_732: '2026-11-06' })
  const created = execute(next, 'account_new', 'button_735').session
  assert.match(JSON.stringify(projectLedgerRecord(screens.account_history!, 'account_history', created)), /2026-11-06/)
})

test('opening a completed card statement cannot replace Main matching or statement readback', () => {
  let session = execute(initial(), 'reconcile_card', 'button_1856').session
  session = execute(session, 'reconcile_card_ready', 'button_1858').session
  assert.equal(selectedStatement(session).accountId, 'card')
  assert.equal(resolveFinanceDestination('reconcile_match', session), 'reconcile_match')
  const projection = JSON.stringify(projectLedgerRecord(screens.statements!, 'statements', session))
  assert.match(projection, /Main account/)
  assert.match(projection, /12,345.67/)
  assert.ok(!projection.includes('685.20'))
})

test('a new import excludes retained references and cannot create or undo another batch’s cash', () => {
  let session = execute(initial(), 'import_confirm', 'button_1273').session
  const original = structuredClone(session.records.movements)
  session = navigate(session, 'transactions', 'import_upload')
  const result = execute(session, 'import_confirm', 'button_1273')
  assert.equal(result.destination, 'import_confirm')
  assert.deepEqual(result.session.records.movements, original)
})

test('the duplicate decision opens its chosen review without recording anything before confirmation', () => {
  const session = fields(initial(), 'import_duplicates', { select_1266: 'Treat as a separate transaction after review' })
  const result = execute(session, 'import_duplicates', 'button_1267')
  assert.equal(result.destination, 'import_duplicate_included')
  assert.deepEqual(result.session.records.movements, initial().records.movements)
  assert.ok(result.session.records.ledger.importReview?.rows.some(item => item.reference === 'OL-1082-B'))
})

test('separate submissions to the same payee remain separate rows after shared paging deduplication', () => {
  let session = initial()
  for (const amount of ['10.00', '20.00']) {
    session = navigate(session, 'transactions', 'transaction_new')
    session = fields(session, 'transaction_new', { input_618: 'Repeated party', input_621: amount, input_622: '2026-11-06' })
    session = execute(session, 'transaction_new', 'button_634').session
  }
  const projected = projectLedgerRecord(screens.transactions!, 'transactions', session)
  const list = presentFinanceList(projected, 'transactions', session, screens,
    { empty: 'Empty', clear: 'Clear', count: String }).screen
  const ids = financeMovements(session).filter(item => item.payee === 'Repeated party').map(item => `movement-${item.id}`)
  assert.equal(financeRecordNodes(list, session.state).filter(node => ids.includes(node.id)).length, 2)
})

test('the seeded October transfer requires reopening its own retained statement before linked editing', () => {
  let session = navigate(initial(), 'account_eur', 'transfer')
  let result = execute(session, 'transfer', 'button_696')
  assert.equal(result.destination, 'locked_transaction')
  session = navigate(result.session, 'locked_transaction', 'reconcile_reopen')
  assert.equal(session.records.ledger.selectedStatementId, 'statement-october')
  result = execute(session, 'reconcile_reopen', 'button_3237')
  assert.equal(result.destination, 'transfer_new')
  assert.equal(result.session.records.ledger.transferReview?.id, 'transfer-october')
  assert.match(ledgerFieldValues('reconcile_reopen', result.session).input_902!, /Main → Euro account/)
  assert.equal(result.session.records.ledger.statements['statement-october']?.status, 'matching')
  assert.equal(result.session.records.ledger.statements['statement-november']?.status, 'matching')
  session = fields(result.session, 'transfer_new', { input_680: '105.00', input_681: '120.75' })
  session = execute(session, 'transfer_new', 'button_687').session
  session = execute(session, 'transfer_confirm', 'button_690').session
  assert.equal(statementDifference(session, session.records.ledger.statements['statement-october']), 500)
  // The earlier reopening must be repaired before November may complete.
  session = fields(session, 'reconcile', { input_829: '2026-10-31', input_830: '12874.07' })
  session = execute(session, 'reconcile', 'button_834').session
  session = execute(session, 'reconcile_ready', 'button_869').session
  assert.equal(session.records.ledger.statements['statement-october']?.status, 'complete')
  // November anchors to the repaired closing and retains its separate £24.60 refund.
  assert.equal(statementDifference(session, session.records.ledger.statements['statement-november']), 2960)
  assert.equal(session.records.ledger.statements['statement-october']?.history[0]?.snapshot
    .find(item => item.id === 'transfer-october-out')?.amount, '-100.00')
})
