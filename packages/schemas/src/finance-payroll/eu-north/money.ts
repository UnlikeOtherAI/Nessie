import { z } from 'zod'

export const amount = z.string().regex(/^(0|[1-9]\d{0,17})(\.\d{1,2})?(?![\s\S])/)
  .describe('Non-negative money in the pay currency, up to two decimal places.')
export const payDate = z.string().date().startsWith('2026-').describe('Calendar date in the 2026 tax year.')
export const percent = z.string().regex(/^(0|[1-9]\d?|100)(\.\d{1,4})?(?![\s\S])/)
  .refine(value => Number(value) <= 100, 'Rate must be at most 100 percent')
export const common = {
  gross: amount.regex(/[1-9]/, 'Gross must be positive'),
  payDate,
  domesticEmployment: z.literal(true).describe('Resident employee working locally under domestic social insurance.'),
  cashSalaryOnly: z.literal(true).describe('Regular cash salary only. No benefits, arrears, or exceptional payments.'),
  noOtherDeductions: z.literal(true).describe('No payroll deductions or contributions beyond the fields supplied.'),
}
export function scaled(value: string, scale: number): bigint {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(scale, '0'))
}
export function cents(value: string): bigint {
  return scaled(value, 2)
}
export function format(value: bigint): string {
  return (value / 100n).toString() + '.' + (value % 100n).toString().padStart(2, '0')
}
export function nearest(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator
}
export function basisPoints(base: bigint, rate: bigint): bigint {
  return nearest(base * rate, 10000n)
}
export function min(a: bigint, b: bigint): bigint {
  return a < b ? a : b
}
export function positive(value: bigint): bigint {
  return value > 0n ? value : 0n
}
export function unsupported(reason: string) {
  return { status: 'unsupported' as const, reason }
}
export function result(policyVersion: string, gross: bigint, groups: {
  incomeTax: Record<string, bigint>
  employeeContributions: Record<string, bigint>
  employerContributions: Record<string, bigint>
}) {
  const sum = (group: Record<string, bigint>) => Object.values(group).reduce((total, item) => total + item, 0n)
  const tax = sum(groups.incomeTax)
  const employee = sum(groups.employeeContributions)
  const net = gross - tax - employee
  if (net < 0n) return unsupported('Deductions exceed the available cash salary.')
  const components = Object.entries(groups).flatMap(([category, entries]) =>
    Object.entries(entries).map(([code, value]) => ({ category, code, amount: format(value) })))
  return {
    status: 'calculated' as const, gross: format(gross), net: format(net), incomeTax: format(tax),
    employeeContributions: format(employee), employerContributions: format(sum(groups.employerContributions)),
    components, policyVersion,
  }
}
