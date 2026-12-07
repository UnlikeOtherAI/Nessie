import type { PayrollPolicyPeriod } from './policy-period.js'

export const UK_PAYROLL_2026_27 = Object.freeze({
  country: 'GB', currency: 'GBP', version: 'gb-paye-nic-2026-27-v1',
  effectiveFrom: '2026-04-06', effectiveThrough: '2027-04-05',
} as const satisfies PayrollPolicyPeriod)

// HMRC PAYE routines v24 appendices A–C. Upper limits are annual *taxable* pounds.
type Band = { upper: bigint | null; percent: bigint }
const restOfUK: readonly Band[] = [
  { upper: 37700n, percent: 20n }, { upper: 125140n, percent: 40n }, { upper: null, percent: 45n },
]
const scotland: readonly Band[] = [
  { upper: 3967n, percent: 19n }, { upper: 16956n, percent: 20n }, { upper: 31092n, percent: 21n },
  { upper: 62430n, percent: 42n }, { upper: 125140n, percent: 45n }, { upper: null, percent: 48n },
]
export const incomeTaxBands = {
  England: restOfUK, Wales: restOfUK, Scotland: scotland, NorthernIreland: restOfUK,
}
export const flatCodes: Readonly<Record<string, bigint | undefined>> = {
  BR: 20n, D0: 40n, D1: 45n, CBR: 20n, CD0: 40n, CD1: 45n,
  SBR: 20n, SD0: 21n, SD1: 42n, SD2: 45n, SD3: 48n, NT: 0n,
}

// HMRC NI guidance v1.1 appendix 1. Thresholds in pence for one earnings period.
export const nicThresholds = {
  weekly: { secondary: 9600n, primary: 24200n, zone: 48100n, upper: 96700n },
  monthly: { secondary: 41700n, primary: 104800n, zone: 208300n, upper: 418900n },
}
type Category = readonly [mainBasisPoints: bigint, aboveUpperBasisPoints: bigint, employerThreshold: 'secondary' | 'zone' | 'upper']
export const nicCategories = {
  A: [800n, 200n, 'secondary'], B: [185n, 200n, 'secondary'], C: [0n, 0n, 'secondary'],
  J: [200n, 200n, 'secondary'], H: [800n, 200n, 'upper'], M: [800n, 200n, 'upper'],
  V: [800n, 200n, 'upper'], Z: [200n, 200n, 'upper'],
  F: [800n, 200n, 'zone'], I: [185n, 200n, 'zone'], S: [0n, 0n, 'zone'], L: [200n, 200n, 'zone'],
  N: [800n, 200n, 'zone'], E: [185n, 200n, 'zone'], K: [0n, 0n, 'zone'], D: [200n, 200n, 'zone'],
} as const satisfies Record<string, Category>
