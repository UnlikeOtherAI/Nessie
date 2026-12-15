import test from 'node:test'
import assert from 'node:assert/strict'
import { type FinanceCurrency, type FinanceMoney } from '@nessie/schemas/finance-money'
import {
  calculateFinanceAllocation, calculateFinanceBalance, calculateFinanceSourceAvailability,
  FinanceMoneyError, sumFinanceMoneyByCurrency,
} from '../src/services/finance-money/index.js'

const money = (amount: string, currency: FinanceCurrency = 'GBP'): FinanceMoney => ({ currency, amount })
const fails = (run: () => unknown, code: string) => assert.throws(run,
  (error: unknown) => error instanceof FinanceMoneyError && error.code === code)

test('120/50/20 balance counts only allocated components, reversal is supplied as active-set change', () => {
  assert.deepEqual(calculateFinanceBalance({ issued: money('120'),
    allocatedPayments: [money('50')], allocatedCredits: [money('20')] }), money('50.00'))
  assert.deepEqual(calculateFinanceBalance({ issued: money('120'),
    allocatedPayments: [money('50')], allocatedCredits: [] }), money('70.00'))
  assert.deepEqual(calculateFinanceSourceAvailability({ source: money('20'), allocations: [], refunds: [] }),
    money('20.00'))
  assert.deepEqual(calculateFinanceBalance({ issued: money('120'),
    allocatedPayments: [], allocatedCredits: [money('20')] }), money('100.00'))
})

test('excess receipt remains unapplied; refund consumes source and never reduces invoice again', () => {
  const allocation = calculateFinanceAllocation({ sourceAvailable: money('150'),
    destinationOutstanding: money('120'), amount: money('120') })
  assert.deepEqual(allocation, { sourceRemaining: money('30.00'), destinationRemaining: money('0.00') })
  assert.deepEqual(calculateFinanceSourceAvailability({ source: money('150'),
    allocations: [money('120')], refunds: [money('10')] }), money('20.00'))
  fails(() => calculateFinanceAllocation({ sourceAvailable: allocation.sourceRemaining,
    destinationOutstanding: allocation.destinationRemaining, amount: money('0.01') }), 'capacity_exceeded')
})

test('full correction of paid invoice creates reusable credit, replacement allocation is separate', () => {
  const originalDue = calculateFinanceBalance({ issued: money('120'),
    allocatedPayments: [money('50')], allocatedCredits: [] })
  const allocation = calculateFinanceAllocation({ sourceAvailable: money('120'),
    destinationOutstanding: originalDue, amount: money('70') })
  assert.deepEqual(allocation.sourceRemaining, money('50.00'))
  assert.deepEqual(allocation.destinationRemaining, money('0.00'))
  assert.deepEqual(calculateFinanceSourceAvailability({ source: money('120'),
    allocations: [money('70')], refunds: [money('50')] }), money('0.00'))
  const replacement = calculateFinanceAllocation({ sourceAvailable: allocation.sourceRemaining,
    destinationOutstanding: money('100'), amount: money('50') })
  assert.deepEqual(replacement.destinationRemaining, money('50.00'))
})

test('negative, overallocated and cross-currency values refuse without clamping or implicit FX', () => {
  fails(() => calculateFinanceBalance({ issued: money('120'), allocatedPayments: [money('121')],
    allocatedCredits: [] }), 'capacity_exceeded')
  fails(() => calculateFinanceBalance({ issued: money('120'), allocatedPayments: [money('-1')],
    allocatedCredits: [] }), 'invalid_input')
  fails(() => calculateFinanceSourceAvailability({ source: money('20'), allocations: [money('20')],
    refunds: [money('0.01')] }), 'capacity_exceeded')
  fails(() => calculateFinanceAllocation({ sourceAvailable: money('20'), destinationOutstanding: money('100', 'EUR'),
    amount: money('10') }), 'currency_mismatch')
  fails(() => calculateFinanceBalance({ issued: money('120'), allocatedPayments: [money('20', 'EUR')],
    allocatedCredits: [] }), 'currency_mismatch')
  fails(() => calculateFinanceAllocation({ sourceAvailable: money('20'), destinationOutstanding: money('100'),
    amount: money('0') }), 'invalid_input')
})

test('mixed-currency reporting returns separate exact groups and no combined amount', () => {
  assert.deepEqual(sumFinanceMoneyByCurrency([money('100', 'EUR'), money('120'), money('-20'),
    money('0.001', 'KWD')]), [money('100.00', 'EUR'), money('100.00'), money('0.001', 'KWD')])
  assert.deepEqual(sumFinanceMoneyByCurrency([]), [])
  fails(() => sumFinanceMoneyByCurrency([money('999999999999999999.99'), money('0.01')]), 'amount_out_of_range')
})
