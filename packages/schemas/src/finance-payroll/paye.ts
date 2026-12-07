import type { PayrollInput } from './contract.js'
import { flatCodes, incomeTaxBands } from './uk-2026-27.js'

function ceil(numerator: bigint, divisor: bigint) {
  return (numerator + divisor - 1n) / divisor
}

// HMRC PAYE v24 §4.3.1. Each block of 500 is rounded separately.
function periodAllowance(code: bigint, periodsPerYear: bigint) {
  if (code === 0n) return 0n
  const blocks = (code - 1n) / 500n
  const remainder = code - 500n * blocks
  return blocks * ceil(500000n, periodsPerYear) + ceil(remainder * 1000n + 900n, periodsPerYear)
}

type TaxCode = { flatRate: bigint } | { allowance: bigint; additionalPay: boolean }

function parseCode(code: string, jurisdiction: PayrollInput['taxJurisdiction']): TaxCode | null {
  if (code === 'NT') return { flatRate: 0n }
  const prefix = jurisdiction === 'Scotland' ? 'S' : jurisdiction === 'Wales' ? 'C' : ''
  const actualPrefix = /^[SC]/.exec(code)?.[0] ?? ''
  if (prefix !== actualPrefix) return null
  if (Object.hasOwn(flatCodes, code)) {
    const flatRate = flatCodes[code]
    if (flatRate !== undefined) return { flatRate }
  }
  const body = code.slice(prefix.length)
  if (body === '0T') return { allowance: 0n, additionalPay: false }
  const suffix = /^([1-9][0-9]{0,5})[LMNT]$(?![\s\S])/.exec(body)
  const additional = /^K([1-9][0-9]{0,5})$(?![\s\S])/.exec(body)
  const digits = suffix?.[1] ?? additional?.[1]
  return digits ? { allowance: BigInt(digits), additionalPay: Boolean(additional) } : null
}

// §4.4 compares unrounded pay to whole-pound ceilings. Calculate tax on
// whole pounds using thresholds and threshold tax truncated to 1/10000 pound.
function bandTax(taxablePence: bigint, periods: bigint, perYear: bigint, jurisdiction: PayrollInput['taxJurisdiction']) {
  if (taxablePence <= 0n) return 0n
  const wholePay = taxablePence / 100n * 10000n
  let annualLower = 0n
  let annualTaxPence = 0n
  for (const { upper, percent } of incomeTaxBands[jurisdiction]) {
    const threshold = upper === null ? null : upper * periods * 10000n / perYear
    if (threshold === null || taxablePence <= ceil(threshold, 10000n) * 100n) {
      const lower = annualLower * periods * 10000n / perYear
      const thresholdTax = annualTaxPence * periods * 100n / perYear
      return (thresholdTax + (wholePay - lower) * percent / 100n) / 100n
    }
    if (upper !== null) {
      annualTaxPence += (upper - annualLower) * percent
      annualLower = upper
    }
  }
  throw new Error('PAYE policy requires an open final band')
}

export function periodPAYE(input: PayrollInput, period: number, gross: bigint, priorPay: bigint, priorTax: bigint) {
  const code = parseCode(input.taxCode, input.taxJurisdiction)
  if (!code) return null
  const cumulative = input.taxBasis === 'cumulative'
  const pay = cumulative ? gross + priorPay : gross
  const periods = BigInt(cumulative ? period : 1)
  const perYear = input.frequency === 'monthly' ? 12n : 52n
  let liability: bigint
  if ('flatRate' in code) {
    liability = pay / 100n * code.flatRate
  } else {
    const adjustment = periodAllowance(code.allowance, perYear) * periods
    const taxable = code.additionalPay ? pay + adjustment : pay - adjustment
    liability = bandTax(taxable, periods, perYear, input.taxJurisdiction)
  }
  const due = cumulative ? liability - priorTax : liability
  const limit = gross / 2n
  return { withheld: due > limit ? limit : due, limited: due > limit }
}
