import assert from 'node:assert/strict'
import test from 'node:test'

import { FinanceCashCommandSchema } from '../finance-cash.js'
import { FINANCE_CASH_COMMAND_BOUNDARIES, FINANCE_NATIVE_ACTION_BOUNDARIES, FINANCE_NATIVE_ACTION_PAGES,
  FINANCE_PAGE_PATHS, FINANCE_PAYABLE_COMMAND_BOUNDARIES, FINANCE_PERSON_CASH_ACTIONS, FINANCE_PERSON_CASH_PAGES,
  FINANCE_PROGRAM_CASH_ACTIONS, financePagePath, isFinanceProgramCashAction } from '../finance-intents.js'
import { FinanceNativeActionSchema } from '../finance-native-ledger.js'
import { FinancePayableCommandSchema } from '../finance-payables.js'

const actionsOf = (schema: { options: unknown }) =>
  (schema.options as { shape: { action: { value: string } } }[]).map(option => option.shape.action.value)

test('every cash command has exactly one side', () => {
  const declared = actionsOf(FinanceCashCommandSchema).sort()
  assert.deepEqual(Object.keys(FINANCE_CASH_COMMAND_BOUNDARIES).sort(), declared)
  assert.deepEqual([...FINANCE_PROGRAM_CASH_ACTIONS, ...FINANCE_PERSON_CASH_ACTIONS].sort(), declared)
  for (const action of FINANCE_PERSON_CASH_ACTIONS) assert.ok(FINANCE_PERSON_CASH_PAGES[action], action)
})

test('recording money, sign-off and every legal or payable change stay with the person', () => {
  for (const action of ['account', 'reverseEntry', 'entry', 'transfer', 'postReceipt', 'voidReceipt', 'import',
    'statementImport', 'statementClose', 'statementReopen', 'statementCorrect', 'matchGroup', 'postScheduled']) {
    assert.equal(isFinanceProgramCashAction(action), false, action)
  }
  assert.equal(isFinanceProgramCashAction('toString'), false)
  assert.deepEqual(Object.keys(FINANCE_PAYABLE_COMMAND_BOUNDARIES).sort(),
    actionsOf(FinancePayableCommandSchema).sort())
  assert.ok(Object.values(FINANCE_PAYABLE_COMMAND_BOUNDARIES).every(side => side === 'person'))
  assert.deepEqual(Object.keys(FINANCE_NATIVE_ACTION_BOUNDARIES).sort(),
    [...FinanceNativeActionSchema.options].sort())
  assert.ok(Object.values(FINANCE_NATIVE_ACTION_BOUNDARIES).every(side => side === 'person'))
  for (const action of FinanceNativeActionSchema.options) assert.ok(FINANCE_NATIVE_ACTION_PAGES[action], action)
})

test('a record page without its record opens the record’s list', () => {
  assert.equal(financePagePath('receipt', 'a b'), '/finance/live/cash/receipts/a%20b')
  assert.equal(financePagePath('receipt'), '/finance/live/cash/receipts')
  assert.equal(financePagePath('statement', 's'), '/finance/live/cash/reconciliation/s?tab=statements')
  assert.equal(financePagePath('statement'), '/finance/live/cash/reconciliation')
  assert.equal(financePagePath('bankLine', 'line'), '/finance/live/cash/reconciliation/line')
  assert.equal(financePagePath('invoicePreparation'), '/finance/live/invoices/preparations')
  assert.equal(financePagePath('books', 'ignored'), '/admin/apps/xero?tab=about')
  for (const [page, path] of Object.entries(FINANCE_PAGE_PATHS)) {
    assert.doesNotMatch(financePagePath(page as keyof typeof FINANCE_PAGE_PATHS), /:id/u, page + ' ' + path)
  }
})
