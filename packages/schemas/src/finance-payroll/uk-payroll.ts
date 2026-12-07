import { FINANCE_DECIMAL_LIMITS } from '../finance-money.js'
import { invalidInput, PayrollInputSchema, pence, pounds, unsupported, type PayrollInput } from './contract.js'
import { periodNIC } from './nic.js'
import { periodPAYE } from './paye.js'
import { UK_PAYROLL_2026_27 } from './uk-2026-27.js'

function taxPeriod(input: PayrollInput) {
  const start = new Date(UK_PAYROLL_2026_27.effectiveFrom)
  const date = new Date(input.payDate)
  if (input.frequency === 'weekly') return Math.floor((date.getTime() - start.getTime()) / (7 * 86400000)) + 1
  const months = (date.getUTCFullYear() - start.getUTCFullYear()) * 12 + date.getUTCMonth() - start.getUTCMonth()
  return months + (date.getUTCDate() >= start.getUTCDate() ? 1 : 0)
}

const maxPence = 10n ** BigInt(FINANCE_DECIMAL_LIMITS.amountIntegerDigits + 2) - 1n

/** Pure preview of one eligible payment. Inputs and results are JSON-serializable. */
export function calculateUK2026(raw: unknown) {
  const parsed = PayrollInputSchema.safeParse(raw)
  if (!parsed.success) return invalidInput(parsed.error.issues[0])
  const input = parsed.data
  const policy = UK_PAYROLL_2026_27
  if (input.payDate < policy.effectiveFrom || input.payDate > policy.effectiveThrough) return unsupported('unsupported_pay_date')
  if (input.yearToDateBeforePayment.taxYearStart !== policy.effectiveFrom) return unsupported('history_tax_year_mismatch')
  const period = taxPeriod(input)
  if (period > 52) return unsupported('unsupported_week_53')
  const gross = pence(input.grossPay)
  const priorPay = pence(input.yearToDateBeforePayment.taxablePay)
  const priorTax = pence(input.yearToDateBeforePayment.taxPaid)
  if (priorTax > priorPay) return unsupported('invalid_history')
  const tax = periodPAYE(input, period, gross, priorPay, priorTax)
  if (!tax) return unsupported('unsupported_tax_code')
  const nic = periodNIC(input, gross)
  const net = gross - tax.withheld - nic.employee
  const totalTax = priorTax + tax.withheld
  if ([priorPay + gross, totalTax, net, gross + nic.employer].some(amount => amount > maxPence)) {
    return unsupported('amount_out_of_range')
  }
  return {
    status: 'calculated', policyVersion: policy.version, currency: policy.currency, period,
    grossPay: pounds(gross), paye: pounds(tax.withheld), employeeNIC: pounds(nic.employee),
    employerNIC: pounds(nic.employer), netPay: pounds(net), employerCost: pounds(gross + nic.employer),
    payeLimitApplied: tax.limited,
    yearToDate: { taxYearStart: policy.effectiveFrom, taxablePay: pounds(priorPay + gross), taxPaid: pounds(totalTax) },
  } as const
}
