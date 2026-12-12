// Amounts are nonnegative minor units. All rates below use hundredths of one percent.
export const min = (a: bigint, b: bigint) => a < b ? a : b
export const max = (a: bigint, b: bigint) => a > b ? a : b
export const rate = (base: bigint, basisPoints: bigint) => (base * basisPoints + 5_000n) / 10_000n
export const money = (cents: bigint) => `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
export const unsupported = (reason: string) => ({ status: 'unsupported' as const, reason })
type Amounts = Record<string, bigint>

export function result(country: string, gross: bigint, incomeTax: bigint, employee: Amounts, employer: Amounts) {
  const sum = (lines: Amounts) => Object.values(lines).reduce((total, value) => total + value, 0n)
  const employeeContributions = sum(employee)
  const employerContributions = sum(employer)
  const lines = (kind: 'employee' | 'employer', values: Amounts) => Object.entries(values)
    .map(([code, value]) => ({ code, kind, amount: money(value) }))
  return {
    status: 'calculated' as const, policyVersion: `${country}-2026-monthly-v1`,
    gross: money(gross), incomeTax: money(incomeTax), net: money(gross - incomeTax - employeeContributions),
    employeeContributions: money(employeeContributions), employerContributions: money(employerContributions),
    employerCost: money(gross + employerContributions),
    components: [
      { code: 'incomeTax', kind: 'tax' as const, amount: money(incomeTax) },
      ...lines('employee', employee), ...lines('employer', employer),
    ],
  }
}
