import assert from 'node:assert/strict'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { financeMovement, financeMovements, accountBalanceMinor } from '../src/components/features/finance/ledger-model'
import { settlements } from '../src/components/features/finance/business-model'
import { commitSettlement } from '../src/components/features/finance/business-settlement'

const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })

test('business allocations reference canonical bank entries without duplicate cash', () => {
  const session = initial(), movements = financeMovements(session)
  assert.equal(movements.filter(row => row.reference === 'INV-014' && row.amount === '450.00').length, 1)
  assert.equal(movements.filter(row => row.reference === 'SP224A' && row.amount === '-100.00').length, 1)
  assert.equal(session.records.business.allocations['inv014-original']?.movementId, 'oak014')
  assert.equal(session.records.business.allocations['sp224-original']?.movementId, 'power-original')
  assert.equal(settlements(session, 'inv014').paid, 45000)
  assert.equal(settlements(session, 'sp224').paid, 10000)
  const refund = financeMovement(session, 'office-refund')!
  assert.equal(refund.date, '2026-11-03')
  assert.equal(refund.category, 'Office supplies')
  assert.equal(refund.kind, 'refund')
  assert.equal(accountBalanceMinor(session, 'main', '2026-11-03'), 1234567)
})

test('settlement commits use the active matching account and keep currencies separate', () => {
  const session = initial()
  session.records.business.invoices.inv015 = { ...session.records.business.invoices.inv015,
    status: 'issued', currency: 'EUR' }
  const draft = { id: 'integration-eur-payment', recordId: 'inv015' as const, kind: 'payment' as const,
    amount: '50.00', date: '2026-11-07', account: 'Euro account', currency: 'EUR' }
  const saved = commitSettlement(session, draft)
  const cash = financeMovement(saved, draft.id)!
  assert.equal(cash.accountId, 'eur')
  assert.equal(cash.currency, 'EUR')
  assert.equal(cash.kind, 'income')
  assert.equal(accountBalanceMinor(saved, 'eur') - accountBalanceMinor(session, 'eur'), 5000)
  assert.equal(accountBalanceMinor(saved, 'main'), accountBalanceMinor(session, 'main'))
  session.records.ledger.accounts.eur!.archived = true
  const rejected = commitSettlement(session, { ...draft, id: 'archived-eur-payment' })
  assert.equal(rejected.records.business.error, 'account')
  assert.equal(financeMovement(rejected, 'archived-eur-payment'), undefined)
})
