import { z } from 'zod'
import { FinanceNonnegativeAmountSchema, FinancePercentageSchema } from '../../finance-money.js'

export function scaled(value: string, places: number): bigint {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(places, '0'))
}

export const cents = (value: string) => scaled(value, 2)
const euros = (c: bigint) => `${c / 100n}.${(c % 100n).toString().padStart(2, '0')}`
export const halfUp = (numerator: bigint, denominator: bigint) => (numerator + denominator / 2n) / denominator
export const charge = (base: bigint, basisPoints: bigint) => halfUp(base * basisPoints, 10000n)
export const percentage = (base: bigint, rate: string) => halfUp(base * scaled(rate, 6), 100000000n)
export const attest = (terms: string) => z.literal(true, { errorMap: () => ({ message: terms }) }).describe(terms)
export const amount = FinanceNonnegativeAmountSchema.refine(v => (v.split('.')[1]?.length ?? 0) <= 2,
  'Enter EUR with at most two decimal places')
export const rate = FinancePercentageSchema
export const common = {
  gross: amount.describe('Gross cash wage for this calendar month, in EUR.'),
  currency: z.literal('EUR'),
  payDate: z.string().length(10).date().startsWith('2026-').describe('Effective payment date in 2026.'),
  ordinaryMonth: attest('One complete calendar month, paid in that same month as a single fixed cash wage.'),
  domesticEmployment: attest('Adult private-sector employee resident, working and fully insured in the stated country.'),
  ordinaryPayOnly: attest('No bonuses, holiday pay supplement, overtime, sick pay, benefits in kind, expenses, '
    + 'net deductions, salary sacrifice, special status, corrections or extra payments in this run.'),
}

export type Bucket = 'incomeTax' | 'employeeContributions' | 'employerContributions'
export type Line = { code: string; category: Bucket; cents: bigint }
export const employee = (code: string, cents: bigint): Line => ({ code, category: 'employeeContributions', cents })
export const employer = (code: string, cents: bigint): Line => ({ code, category: 'employerContributions', cents })
export const tax = (code: string, cents: bigint): Line => ({ code, category: 'incomeTax', cents })
export const unsupported = (reason: string) => ({ status: 'unsupported' as const, reason })
export function calculated(policyVersion: string, gross: bigint, lines: Line[]) {
  const totals = { incomeTax: 0n, employeeContributions: 0n, employerContributions: 0n }
  for (const line of lines) totals[line.category] += line.cents
  const net = gross - totals.incomeTax - totals.employeeContributions
  if (net < 0n) return unsupported('Withholding exceeds the cash wage.')
  return {
    status: 'calculated' as const, policyVersion, gross: euros(gross), net: euros(net),
    incomeTax: euros(totals.incomeTax), employeeContributions: euros(totals.employeeContributions),
    employerContributions: euros(totals.employerContributions),
    components: lines.map(({ code, category, cents: value }) => ({ code, category, amount: euros(value) })),
  }
}
