import type { z } from 'zod'
import type { euSoutheastPayrollSchemas } from './inputs.js'
import { cents, max, min, rate, result, rounded, unsupported } from './amounts.js'

type Input = z.infer<typeof euSoutheastPayrollSchemas.CY>
const ghsCap = 18000000n

function healthBase(gross: bigint, month: bigint) {
  return min(gross, max(0n, ghsCap - gross * (month - 1n)))
}

export function cyprus(input: Input) {
  const gross = cents(input.gross)
  if (gross % 100n !== 0n) return unsupported('This fixed-salary profile requires whole-euro SIS earnings.')
  const insurable = min(574200n, gross)
  const socialInsurance = rate(insurable, 880n)
  const currentHealthBase = healthBase(gross, BigInt(input.payPeriod.slice(-2)))
  const annualGross = 12n * gross
  let annualHealth = 0n
  for (let month = 1n; month <= 12n; month++) annualHealth += rate(healthBase(gross, month), 265n)
  const taxable = annualGross - min(annualGross / 5n, 12n * socialInsurance + annualHealth)
  // TD59 part C: keep fractional cents through the band sum, then round the monthly tax once.
  const band = (from: bigint, to: bigint) => max(0n, min(taxable, to) - from)
  const annualHundredthsOfCent = band(2200000n, 3200000n) * 20n + band(3200000n, 4200000n) * 25n
    + band(4200000n, 7200000n) * 30n + max(0n, taxable - 7200000n) * 35n
  return result('CY-2026-TD59-v1', gross, 'paye', rounded(annualHundredthsOfCent, 1200n),
    { socialInsurance, ghs: rate(currentHealthBase, 265n) },
    { socialInsurance, ghs: rate(currentHealthBase, 290n), redundancy: rate(insurable, 120n),
      humanResourceDevelopment: rate(insurable, 50n), socialCohesion: rate(gross, 200n), centralHolidayFund: 0n })
}
