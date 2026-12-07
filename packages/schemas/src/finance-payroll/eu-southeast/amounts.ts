export function cents(value: string): bigint {
  const [euros, fraction = ''] = value.split('.')
  return BigInt(euros + fraction.padEnd(2, '0'))
}

function decimal(amount: bigint): string {
  return (amount / 100n).toString() + '.' + (amount % 100n).toString().padStart(2, '0')
}

/** Nearest integer, positive half up. Inputs are non-negative cents or rational numerators. */
export function rounded(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (2n * denominator)
}

export function min(a: bigint, b: bigint): bigint { return a < b ? a : b }
export function max(a: bigint, b: bigint): bigint { return a > b ? a : b }
export function rate(base: bigint, basisPoints: bigint): bigint { return rounded(base * basisPoints, 10000n) }

export function unsupported(reason: string) {
  return { status: 'unsupported' as const, reason }
}

type Funds = Record<string, bigint>

export function result(
  policyVersion: string, gross: bigint, taxCode: string, tax: bigint, employee: Funds, employer: Funds,
) {
  const sum = (funds: Funds) => Object.values(funds).reduce((a, b) => a + b, 0n)
  const employeeTotal = sum(employee)
  const net = gross - tax - employeeTotal
  if (net < 0n) return unsupported('Deductions exceed gross pay; a separate payroll determination is required.')
  const entries = (funds: Funds, kind: 'employeeContribution' | 'employerContribution') =>
    Object.entries(funds).map(([code, amount]) => ({ code, kind, amount: decimal(amount) }))
  return {
    status: 'calculated' as const, gross: decimal(gross), net: decimal(net), incomeTax: decimal(tax),
    employeeContributions: decimal(employeeTotal), employerContributions: decimal(sum(employer)), policyVersion,
    components: [{ code: taxCode, kind: 'incomeTax' as const, amount: decimal(tax) },
      ...entries(employee, 'employeeContribution'), ...entries(employer, 'employerContribution')],
  }
}
