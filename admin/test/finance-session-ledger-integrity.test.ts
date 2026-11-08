import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import { financeMovement, financeMovements, updateLedger, commitLedgerMovement, accountBalanceMinor,
  type LedgerTransfer } from '../src/components/features/finance/ledger-model'
import { commitLedgerTransferRecord, retireLedgerTransfer } from '../src/components/features/finance/ledger-mutation'
import { selectedStatement, statementCandidates, statementDifference, statementSelectedIds,
  statementOpeningMinor } from '../src/components/features/finance/ledger-reconciliation'
import { ledgerReconciliationFields } from '../src/components/features/finance/ledger-reconciliation'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const data = new URL('../src/components/features/finance/data/', import.meta.url)
const screens = JSON.parse(readFileSync(new URL('desktop.json', data), 'utf8')) as Record<string, MockScreen>
const defaults = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).defaults
const initial = (): FinanceSession => ({ state: { ...defaults }, records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const flatten = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...flatten(node.children ?? [])])
const nodes = (session: FinanceSession, screen: string): MockNode[] =>
  flatten(projectFinanceRecords(screens[screen]!, screen, session).content)
const act = (session: FinanceSession, screen: string, nodeId: string, destination?: string) => {
  const node = nodes(session, screen).find(item => item.id === nodeId)
  return applyFinanceCommand(session, { screen, nodeId,
    actions: destination ? [{ type: 'navigation', targetRoute: destination }] : node?.interaction ?? [] })
}
const fields = (session: FinanceSession, screen: string, values: Record<string, string>) => Object.entries(values)
  .reduce((current, [id, value]) => setFinanceSearch(current, screen, id, value), session)
const transfer = (id = 'integrity-transfer'): LedgerTransfer => ({ id, fromId: 'main', toId: 'eur', sent: '100.00',
  received: '115.00', fee: '2.50', date: '2026-11-08', movementIds: [] })
const completeNovember = (session: FinanceSession): FinanceSession => {
  session = fields(session, 'reconcile_match', { checkbox_2648: 'true' })
  assert.equal(statementDifference(session), 0)
  return act(session, 'reconcile_ready', 'button_869').session
}

test('PF02-01: canonical single writer refuses every linked leg and fee mutation', () => {
  const session = commitLedgerTransferRecord(initial(), transfer())
  for (const id of session.records.ledger.transfers['integrity-transfer']!.movementIds) {
    const row = financeMovement(session, id)!
    for (const changed of [{ ...row, amount: '-101.00' }, { ...row, deleted: true },
      { ...row, transferId: undefined, kind: 'expense' as const }, { ...row, note: 'isolated edit' }]) {
      const result = commitLedgerMovement(session, changed)
      assert.deepEqual(result.records.movements, session.records.movements)
      assert.equal(result.records.ledger.mutationIssue?.key, 'pairedTransfer')
    }
  }
  assert.equal(commitLedgerMovement(initial(), { ...financeMovement(session, 'integrity-transfer-out')!,
    id: 'orphan', transferId: undefined }).records.ledger.mutationIssue?.key, 'pairedTransfer')
})

test('PF02-01: report, general, day and fee doorways retain the exact transfer owner', () => {
  let session = commitLedgerTransferRecord(initial(), transfer('second-transfer'))
  for (const screen of ['report_activity', 'transactions', 'transactions_day']) {
    for (const leg of ['out', 'in', 'fee']) {
      const row = `second-transfer-${leg}`
      const result = applyFinanceCommand(session, { screen, actions: [
        { type: 'set_state', stateKey: 'finance_movement', value: row },
        { type: 'navigation', targetRoute: 'transaction' },
      ] })
      assert.equal(result.destination, 'transfer')
      assert.equal(result.session.records.ledger.selectedTransferId, 'second-transfer')
      assert.equal(result.session.records.ledger.selectedMovementId, row)
      assert.equal(resolveFinanceDestination('transaction_edit', result.session), 'transfer')
      session = result.session
    }
  }
})

test('PF02-01: paired updates and retirement are atomic, scoped, and idempotent', () => {
  let session = commitLedgerTransferRecord(initial(), transfer())
  const repeated = commitLedgerTransferRecord(session, transfer())
  assert.deepEqual(repeated.records.movements, session.records.movements)
  session = commitLedgerTransferRecord(session, { ...transfer(), sent: '101.25', received: '116.75', fee: '1.00' })
  assert.equal(financeMovement(session, 'integrity-transfer-out')?.amount, '-101.25')
  assert.equal(financeMovement(session, 'integrity-transfer-in')?.amount, '116.75')
  assert.equal(financeMovement(session, 'integrity-transfer-fee')?.amount, '-1.00')
  const tombstones = retireLedgerTransfer(session, 'integrity-transfer')
  assert.equal(financeMovements(tombstones).filter(row => row.transferId === 'integrity-transfer').length, 0)
  assert.equal(tombstones.records.ledger.transfers['integrity-transfer']?.retired, true)
  assert.deepEqual(retireLedgerTransfer(tombstones, 'integrity-transfer').records, tombstones.records)
  assert.equal(financeMovement(tombstones, 'transfer-october-out')?.amount, '-100.00')
  assert.deepEqual(commitLedgerTransferRecord(tombstones, transfer()).records.movements, tombstones.records.movements)
})

test('PF02-01: any locked or allocated leg prevents the entire transfer operation', () => {
  const initialSession = commitLedgerTransferRecord(initial(), transfer())
  for (const leg of ['out', 'in', 'fee']) {
    const session = structuredClone(initialSession)
    const row = financeMovement(session, `integrity-transfer-${leg}`)!
    session.records.movements[row.id] = { ...row, locked: true }
    assert.deepEqual(commitLedgerTransferRecord(session, { ...transfer(), sent: '102.00', received: '117.00',
      fee: '0.00' }).records.movements, session.records.movements)
    assert.deepEqual(retireLedgerTransfer(session, transfer().id).records.movements, session.records.movements)
  }
  const allocated = structuredClone(initialSession)
  allocated.records.business.allocations['transfer-test'] = { ...allocated.records.business.allocations['inv014-original']!,
    id: 'transfer-test', movementId: 'integrity-transfer-in', amount: 10000, linked: true }
  assert.deepEqual(retireLedgerTransfer(allocated, transfer().id).records.movements, allocated.records.movements)
})

test('PF02-01: scheduled transfer uses the canonical paired commit and exact occurrence identity', () => {
  let session = initial()
  session = fields(session, 'software_missed_entry', { select_617: 'Transfer', select_619: 'Euro account · EUR',
    select_678: 'Main account · GBP', input_621: '100.00', input_681: '90.00', input_622: '2026-11-08' })
  const result = act(session, 'software_missed_entry', 'button_634')
  assert.equal(result.destination, 'software_missed_saved')
  session = result.session
  const occurrence = session.records.settings.schedules.software!.occurrences['2026-11-01']!
  const owner = session.records.ledger.transfers[occurrence.transferId!]!
  assert.ok(owner)
  assert.deepEqual(occurrence.movementIds, owner.movementIds)
  for (const id of occurrence.movementIds!) assert.equal(financeMovement(session, id)?.transferId, owner.id)
  assert.deepEqual(act(session, 'software_missed_entry', 'button_634').session.records.movements, session.records.movements)
  const view = act(session, 'software_missed_saved', 'button_2072', 'transaction')
  assert.equal(view.destination, 'transfer')
  assert.equal(view.session.records.ledger.selectedTransferId, owner.id)
})

test('PF02-02/CZ-PF-01: exact -10 GBP Oct31 insertion requires explicit reopen and leaves October immutable', () => {
  const opened = applyFinanceCommand(initial(), { screen: 'transactions',
    actions: [{ type: 'navigation', targetRoute: 'transaction_new' }] }).session
  const task = structuredClone(opened.records.receipts.movementTask)
  assert.ok(task)
  let session = fields(opened, 'transaction_new', { input_618: 'Late October charge', input_621: '10.00',
    input_622: '2026-10-31' })
  const october = structuredClone(session.records.ledger.statements['statement-october'])
  const cash = structuredClone(session.records.movements)
  const result = act(session, 'transaction_new', 'button_634')
  assert.equal(result.destination, 'transaction_new')
  assert.equal(result.session.records.ledger.error?.key, 'closedPeriod')
  assert.deepEqual(result.session.records.movements, cash)
  assert.deepEqual(result.session.records.ledger.statements['statement-october'], october)
  assert.equal(statementOpeningMinor(result.session, selectedStatement(result.session)), 1287907)
  session = act(result.session, 'transaction_new', 'ledger-review-period').session
  assert.deepEqual(session.records.receipts.movementTask, task)
  assert.equal(session.records.ledger.selectedStatementId, 'statement-october')
  assert.equal(ledgerReconciliationFields('reconcile_reopen', session).input_902, '')
  const cancelled = act(session, 'reconcile_reopen', 'button_904')
  assert.equal(cancelled.destination, 'transaction_new')
  assert.equal(cancelled.session.records.ledger.statements['statement-october']?.status, 'complete')
  const invalid = act(fields(session, 'reconcile_reopen', { input_902: ' ' }), 'reconcile_reopen', 'button_903')
  assert.equal(invalid.session.records.ledger.error?.key, 'required')
  session = fields(session, 'reconcile_reopen', { input_902: 'Missed October bank charge reviewed' })
  const reopened = act(session, 'reconcile_reopen', 'button_903')
  assert.equal(reopened.destination, 'transaction_new')
  assert.equal(reopened.session.fields['transaction_new:input_621'], '10.00')
  assert.deepEqual(reopened.session.records.receipts.movementTask, task)
  session = act(reopened.session, 'transaction_new', 'button_634').session
  const late = financeMovement(session, session.records.ledger.selectedMovementId)!
  assert.equal(late.amount, '-10.00'); assert.equal(late.date, '2026-10-31')
  const statement = session.records.ledger.statements['statement-october']!
  assert.deepEqual(statement.history[0]?.snapshot, october!.snapshot)
  assert.equal(statement.history[0]?.closing, '12879.07')
  assert.equal(statement.history[0]?.actor, 'You')
  assert.equal(statement.history[0]?.reason, 'Missed October bank charge reviewed')
  assert.ok(statementCandidates(session, statement).some(row => row.id === late.id))
})

test('PF02-02/UK-07: ordinary November keeps prior close and carries older unmatched identities', () => {
  const session = initial()
  assert.equal(statementOpeningMinor(session, selectedStatement(session)), 1287907)
  const ordinary = completeNovember(session)
  assert.equal(selectedStatement(ordinary).opening, ordinary.records.ledger.statements['statement-october']!.closing)
  assert.equal(selectedStatement(ordinary).closing, '12345.67')
  const older = structuredClone(session)
  const october = older.records.ledger.statements['statement-october']!
  const outstanding = october.snapshot.find(row => row.id === 'travel-bus')!
  october.snapshot = october.snapshot.filter(row => row.id !== outstanding.id)
  october.selected = october.selected.filter(id => id !== outstanding.id)
  october.closing = '12894.07'
  assert.ok(statementCandidates(older, selectedStatement(older)).some(row => row.id === outstanding.id))
  assert.equal(statementOpeningMinor(older, selectedStatement(older)), 1289407)
  assert.equal(statementDifference(older), 960)
  const matched = fields(older, 'reconcile_match', { 'ledger-match-travel-bus': 'true', checkbox_2648: 'true' })
  assert.ok(statementSelectedIds(matched, selectedStatement(matched)).includes('travel-bus'))
  assert.equal(statementDifference(matched), 0)
  assert.ok(selectedStatement(completeNovember(matched)).snapshot.some(row => row.id === 'travel-bus'))
})

test('PF02-02: reopen cascades by account, retains completions, and requires chronological zero-difference repair', () => {
  let session = completeNovember(initial())
  const november = structuredClone(selectedStatement(session))
  session = updateLedger(session, { selectedStatementId: 'statement-october' })
  session = fields(session, 'reconcile_reopen', { input_902: 'Review chain before late charge' })
  session = act(session, 'reconcile_reopen', 'button_903').session
  assert.equal(session.records.ledger.statements['statement-november']?.status, 'matching')
  assert.deepEqual(session.records.ledger.statements['statement-november']?.history[0]?.snapshot, november.snapshot)
  session = updateLedger(session, { selectedStatementId: 'statement-november' })
  assert.equal(act(session, 'reconcile_ready', 'button_869').session.records.ledger.error?.key, 'continuity')
  session = updateLedger(session, { selectedStatementId: 'statement-october' })
  session = commitLedgerMovement(session, { id: 'late', payee: 'Late charge', reference: '', accountId: 'main',
    account: 'Main account', amount: '-10.00', currency: 'GBP', date: '2026-10-31', category: 'Fees', kind: 'expense' })
  session = fields(session, 'reconcile', { input_829: '2026-10-31', input_830: '12869.07' })
  session = act(session, 'reconcile', 'button_834').session
  assert.equal(statementDifference(session), 0)
  session = act(session, 'reconcile_ready', 'button_869').session
  assert.equal(selectedStatement(session).status, 'complete')
  session = updateLedger(session, { selectedStatementId: 'statement-november' })
  session = fields(session, 'reconcile', { input_829: '2026-11-03', input_830: '12335.67' })
  session = act(session, 'reconcile', 'button_834').session
  session = fields(session, 'reconcile_match', { checkbox_2648: 'true' })
  assert.equal(statementOpeningMinor(session, selectedStatement(session)), 1286907)
  assert.equal(statementDifference(session), 0)
  session = act(session, 'reconcile_ready', 'button_869').session
  assert.equal(selectedStatement(session).opening, '12869.07')
  assert.equal(selectedStatement(session).closing, '12335.67')
  assert.deepEqual(selectedStatement(session).history[0]?.snapshot, november.snapshot)
})

test('PF02-02: single, paired, and scheduled backdated writes cannot create success receipts', () => {
  const original = initial()
  const paired = commitLedgerTransferRecord(original, { ...transfer(), date: '2026-10-31' })
  assert.equal(paired.records.ledger.mutationIssue?.statementId, 'statement-october')
  assert.deepEqual(paired.records.movements, original.records.movements)
  let session = fields(original, 'software_missed_entry', { select_617: 'Expense',
    select_619: 'Main account · GBP', input_621: '10.00', input_622: '2026-10-31' })
  const result = act(session, 'software_missed_entry', 'button_634')
  assert.equal(result.destination, 'software_missed_entry')
  assert.equal(result.session.records.settings.schedules.software!.occurrences['2026-11-01'], undefined)
  assert.deepEqual(result.session.records.movements, original.records.movements)
  session = completeNovember(original)
  const before = accountBalanceMinor(session, 'main')
  const changed = commitLedgerMovement(session, { ...financeMovement(session, 'office')!, date: '2026-11-08' })
  assert.equal(changed.records.ledger.mutationIssue?.key, 'closedPeriod')
  assert.equal(accountBalanceMinor(changed, 'main'), before)
})
