import type { PayrollInput } from './contract.js'
import { nicCategories, nicThresholds } from './uk-2026-27.js'

// HMRC NI guidance §4.2 looks only at the third decimal of a pound.
// Fractions of a penny from 0.50 through 0.59 therefore round down.
function contribution(earnings: bigint, basisPoints: bigint) {
  return (earnings * basisPoints + 4000n) / 10000n
}

function above(amount: bigint, threshold: bigint) {
  return amount > threshold ? amount - threshold : 0n
}

export function periodNIC(input: PayrollInput, gross: bigint) {
  const thresholds = nicThresholds[input.frequency]
  const [mainRate, upperRate, employerThreshold] = nicCategories[input.nicCategory]
  const belowUpper = gross < thresholds.upper ? gross : thresholds.upper
  const aboveUpper = above(gross, thresholds.upper)
  return {
    employee: contribution(above(belowUpper, thresholds.primary), mainRate) + contribution(aboveUpper, upperRate),
    employer: contribution(above(belowUpper, thresholds[employerThreshold]), 1500n) + contribution(aboveUpper, 1500n),
  }
}
