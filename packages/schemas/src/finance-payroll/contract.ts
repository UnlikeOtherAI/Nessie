import { z } from 'zod'
import { FINANCE_CURRENCY_PRECISION, FinanceNonnegativeAmountSchema } from '../finance-money.js'
import { UK_PAYROLL_2026_27 } from './uk-2026-27.js'

const gbpAmount = FinanceNonnegativeAmountSchema.refine(
  amount => (amount.split('.')[1]?.length ?? 0) <= FINANCE_CURRENCY_PRECISION.GBP,
)

export const PayrollInputSchema = z.object({
  country: z.literal(UK_PAYROLL_2026_27.country),
  currency: z.literal(UK_PAYROLL_2026_27.currency),
  payDate: z.string().date(),
  frequency: z.enum(['weekly', 'monthly']),
  taxJurisdiction: z.enum(['England', 'NorthernIreland', 'Scotland', 'Wales']),
  taxCode: z.string().min(1).max(12),
  taxBasis: z.enum(['cumulative', 'week1Month1']),
  nicCategory: z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'S', 'V', 'Z']),
  employment: z.literal('nonDirector'),
  payComposition: z.literal('ordinaryCashOnly'),
  deductions: z.literal('payeAndClass1Only'),
  grossPay: gbpAmount.refine(amount => /[1-9]/.test(amount)),
  yearToDateBeforePayment: z.object({
    taxYearStart: z.string().date(), taxablePay: gbpAmount, taxPaid: gbpAmount,
  }).strict(),
}).strict()

export type PayrollInput = z.infer<typeof PayrollInputSchema>
type PayrollUnsupportedReason = 'invalid_input' | 'unsupported_country' | 'unsupported_currency'
  | 'unsupported_frequency' | 'unsupported_employment' | 'unsupported_pay_composition' | 'unsupported_deductions'
  | 'unsupported_nic_category' | 'unsupported_jurisdiction' | 'unsupported_tax_code' | 'unsupported_tax_basis'
  | 'unsupported_pay_date' | 'unsupported_week_53' | 'history_tax_year_mismatch' | 'invalid_history' | 'amount_out_of_range'

export function unsupported(reason: PayrollUnsupportedReason) {
  return { status: 'unsupported', reason } as const
}

const fieldReasons: Readonly<Record<string, PayrollUnsupportedReason>> = {
  country: 'unsupported_country', currency: 'unsupported_currency', frequency: 'unsupported_frequency',
  employment: 'unsupported_employment', payComposition: 'unsupported_pay_composition', deductions: 'unsupported_deductions',
  taxJurisdiction: 'unsupported_jurisdiction', taxCode: 'unsupported_tax_code', taxBasis: 'unsupported_tax_basis',
  nicCategory: 'unsupported_nic_category',
}
export function invalidInput(issue: z.ZodIssue | undefined) {
  const field = issue?.path[0]
  return unsupported(typeof field === 'string' && Object.hasOwn(fieldReasons, field)
    ? fieldReasons[field] ?? 'invalid_input' : 'invalid_input')
}

export function pence(amount: string): bigint {
  const [whole, fraction = ''] = amount.split('.')
  return BigInt(whole + fraction.padEnd(2, '0'))
}

export function pounds(pennies: bigint): string {
  const digits = (pennies < 0n ? -pennies : pennies).toString().padStart(3, '0')
  return (pennies < 0n ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2)
}
