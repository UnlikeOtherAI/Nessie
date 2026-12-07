import { z } from 'zod'
import {
  FINANCE_CURRENCY_PRECISION, FINANCE_DECIMAL_LIMITS, FinanceCurrencySchema, FinanceMoneySchema,
  type FinanceCurrency, type FinanceMoney,
} from '@nessie/schemas/finance-money'

export type FinanceMoneyErrorCode = 'invalid_input' | 'unsupported_currency' | 'unsupported_precision'
  | 'amount_out_of_range' | 'currency_mismatch' | 'capacity_exceeded' | 'invalid_components'
  | 'unsupported_correction_basis'

/** Structural, safe error codes; never include supplied commercial values in error messages. */
export class FinanceMoneyError extends Error {
  constructor(readonly code: FinanceMoneyErrorCode) {
    super(code)
    this.name = 'FinanceMoneyError'
  }
}

export function readFinanceInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new FinanceMoneyError('invalid_input')
  return parsed.data
}

export function getFinanceCurrencyPrecision(currency: string): number {
  const parsed = FinanceCurrencySchema.safeParse(currency)
  if (!parsed.success) throw new FinanceMoneyError('unsupported_currency')
  return FINANCE_CURRENCY_PRECISION[parsed.data]
}

/** Input is validated before this internal fixed-scale conversion. */
export function decimalUnits(value: string, scale: number): bigint {
  const negative = value.startsWith('-')
  const [whole = '', fraction = ''] = (negative ? value.slice(1) : value).split('.')
  const units = BigInt(whole + fraction.padEnd(scale, '0'))
  return negative ? -units : units
}

export function financeMoneyToMinorUnits(input: FinanceMoney): bigint {
  if (!input || typeof input !== 'object') throw new FinanceMoneyError('invalid_input')
  const precision = getFinanceCurrencyPrecision(input.currency)
  if (typeof input.amount === 'string' && (input.amount.split('.')[1]?.length ?? 0) > precision) {
    throw new FinanceMoneyError('unsupported_precision')
  }
  const value = readFinanceInput(FinanceMoneySchema, input)
  return decimalUnits(value.amount, precision)
}

export function formatFinanceUnits(precision: number, units: bigint): string {
  if (typeof units !== 'bigint') throw new FinanceMoneyError('invalid_input')
  const magnitude = units < 0n ? -units : units
  const max = 10n ** BigInt(FINANCE_DECIMAL_LIMITS.amountIntegerDigits + precision) - 1n
  if (magnitude > max) throw new FinanceMoneyError('amount_out_of_range')
  const digits = magnitude.toString().padStart(precision + 1, '0')
  const amount = precision === 0 ? digits : digits.slice(0, -precision) + '.' + digits.slice(-precision)
  return (units < 0n ? '-' : '') + amount
}

export function financeMoneyFromMinorUnits(currency: FinanceCurrency, units: bigint): FinanceMoney {
  return { currency, amount: formatFinanceUnits(getFinanceCurrencyPrecision(currency), units) }
}

export function normalizeFinanceMoney(input: FinanceMoney): FinanceMoney {
  const units = financeMoneyToMinorUnits(input)
  return financeMoneyFromMinorUnits(input.currency, units)
}

/** A consumer must declare exactly supported settlement precision; no conversion is implied. */
export function validateFinanceMoneyRepresentation(input: FinanceMoney, precision: number): FinanceMoney {
  const normalized = normalizeFinanceMoney(input)
  if (precision !== getFinanceCurrencyPrecision(normalized.currency)) {
    throw new FinanceMoneyError('unsupported_precision')
  }
  return normalized
}

export function minorAmount(currency: FinanceCurrency, amount: string): bigint {
  const units = financeMoneyToMinorUnits({ currency, amount })
  if (units < 0n) throw new FinanceMoneyError('invalid_input')
  return units
}

export function amountString(currency: FinanceCurrency, units: bigint): string {
  return financeMoneyFromMinorUnits(currency, units).amount
}

/** Positive rational half-up; all calculations here use nonnegative economic magnitudes. */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) throw new FinanceMoneyError('invalid_input')
  return (2n * numerator + denominator) / (2n * denominator)
}

export function requireUniqueIds(ids: string[]): void {
  if (new Set(ids).size !== ids.length) throw new FinanceMoneyError('invalid_components')
}
