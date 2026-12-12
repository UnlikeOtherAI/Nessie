import { z } from 'zod'
import {
  FINANCE_DECIMAL_LIMITS, FinanceAllocationInputSchema, FinanceBalanceInputSchema, FinanceMoneySchema,
  FinanceSourceAvailabilityInputSchema,
  type FinanceAllocationCalculation, type FinanceAllocationInput, type FinanceBalanceInput,
  type FinanceCurrency, type FinanceMoney, type FinanceSourceAvailabilityInput,
} from '@nessie/schemas/finance-money'
import {
  FinanceMoneyError, financeMoneyFromMinorUnits, financeMoneyToMinorUnits, readFinanceInput,
} from './exact.js'

function nonnegative(currency: FinanceCurrency, value: FinanceMoney): bigint {
  if (value.currency !== currency) throw new FinanceMoneyError('currency_mismatch')
  const units = financeMoneyToMinorUnits(value)
  if (units < 0n) throw new FinanceMoneyError('invalid_input')
  return units
}

function remaining(source: FinanceMoney, first: FinanceMoney[], second: FinanceMoney[]): FinanceMoney {
  const currency = source.currency
  const used = [...first, ...second].reduce((sum, value) => sum + nonnegative(currency, value), 0n)
  const result = nonnegative(currency, source) - used
  if (result < 0n) throw new FinanceMoneyError('capacity_exceeded')
  return financeMoneyFromMinorUnits(currency, result)
}

/** Inputs are complete active allocations; unallocated credits do not reduce this invoice. */
export function calculateFinanceBalance(input: FinanceBalanceInput): FinanceMoney {
  const parsed = readFinanceInput(FinanceBalanceInputSchema, input)
  return remaining(parsed.issued, parsed.allocatedPayments, parsed.allocatedCredits)
}

/** Refunds consume reusable source value; they never enter the line-correction capacity calculation. */
export function calculateFinanceSourceAvailability(input: FinanceSourceAvailabilityInput): FinanceMoney {
  const parsed = readFinanceInput(FinanceSourceAvailabilityInputSchema, input)
  return remaining(parsed.source, parsed.allocations, parsed.refunds)
}

/** Arithmetic capacity preview only; debtor/issuer/ledger authority and concurrency are caller checks. */
export function calculateFinanceAllocation(input: FinanceAllocationInput): FinanceAllocationCalculation {
  const parsed = readFinanceInput(FinanceAllocationInputSchema, input)
  const currency = parsed.sourceAvailable.currency
  const source = nonnegative(currency, parsed.sourceAvailable)
  const destination = nonnegative(currency, parsed.destinationOutstanding)
  const amount = nonnegative(currency, parsed.amount)
  if (amount === 0n) throw new FinanceMoneyError('invalid_input')
  if (amount > source || amount > destination) throw new FinanceMoneyError('capacity_exceeded')
  return {
    sourceRemaining: financeMoneyFromMinorUnits(currency, source - amount),
    destinationRemaining: financeMoneyFromMinorUnits(currency, destination - amount),
  }
}

/** Signed reporting amounts aggregate only within their original currency; there is no mixed total. */
export function sumFinanceMoneyByCurrency(input: FinanceMoney[]): FinanceMoney[] {
  const parsed = readFinanceInput(z.array(FinanceMoneySchema).max(FINANCE_DECIMAL_LIMITS.maxAmounts), input)
  const totals = new Map<FinanceCurrency, bigint>()
  for (const value of parsed) {
    totals.set(value.currency, (totals.get(value.currency) ?? 0n) + financeMoneyToMinorUnits(value))
  }
  return [...totals.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([currency, amount]) => financeMoneyFromMinorUnits(currency, amount))
}
