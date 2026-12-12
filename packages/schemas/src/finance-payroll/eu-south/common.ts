import { z } from 'zod'

export const euros = z.string().max(15).regex(/^(0|[1-9]\d{0,11})(\.\d{1,2})?$(?![\s\S])/)
export const ordinaryMonth = {
  currency: z.literal('EUR'),
  gross: euros.describe('Cash salary for this payment, in euros before deductions.'),
  payDate: z.string().length(10).date().startsWith('2026-').describe('Date the salary was paid.'),
  frequency: z.literal('monthly'),
  payKind: z.literal('ordinary-same-month').describe('One full month of regular salary paid in the month earned.'),
  otherPay: z.literal(false).describe('No bonuses, benefits in kind, absences, overtime, arrears or adjustments.'),
  otherDeductions: z.literal(false).describe('No voluntary deductions, garnishments or additional withholding.'),
  contributionRelief: z.literal(false).describe('No reduced contributions, incentives, rebates or exemptions apply.'),
}

export function cents(value: string): bigint {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(2, '0'))
}

function decimal(amount: bigint): string {
  return `${amount / 100n}.${(amount % 100n).toString().padStart(2, '0')}`
}

export function unsupported(reason: string) {
  return { status: 'unsupported' as const, reason }
}

export function exactRate(base: bigint, basisPoints: bigint): bigint | undefined {
  const numerator = base * basisPoints
  return numerator % 10000n === 0n ? numerator / 10000n : undefined
}

type Amounts = Record<string, bigint>

export function calculated(policyVersion: string, gross: bigint, taxName: string, tax: bigint,
  employee: Amounts, employer: Amounts) {
  const sum = (amounts: Amounts) => Object.values(amounts).reduce((a, b) => a + b, 0n)
  const parts = (amounts: Amounts, kind: 'incomeTax' | 'employeeContributions' | 'employerContributions') =>
    Object.entries(amounts).map(([name, value]) => ({ name, kind, amount: decimal(value) }))
  const deductions = sum(employee)
  return {
    status: 'calculated' as const, policyVersion,
    gross: decimal(gross), net: decimal(gross - tax - deductions), incomeTax: decimal(tax),
    employeeContributions: decimal(deductions), employerContributions: decimal(sum(employer)),
    components: [
      ...parts({ [taxName]: tax }, 'incomeTax'),
      ...parts(employee, 'employeeContributions'), ...parts(employer, 'employerContributions'),
    ],
  }
}
