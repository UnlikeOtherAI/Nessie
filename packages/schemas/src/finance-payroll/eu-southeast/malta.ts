import type { z } from 'zod'
import type { euSoutheastPayrollSchemas } from './inputs.js'
import { cents, max, min, rate, result, rounded, unsupported } from './amounts.js'

type Input = z.infer<typeof euSoutheastPayrollSchemas.MT>

// Upper limits of the 0% and 15% bands, in whole EUR. All 25% bands end at EUR 60,000.
const thresholds: Record<Input['fs4Band'], [bigint, bigint]> = {
  single: [12000n, 16000n], married: [15000n, 23000n], 'married-one-child': [17500n, 26500n],
  'married-two-plus': [22500n, 32000n], parent: [13000n, 17500n], 'parent-one-child': [14500n, 21000n],
  'parent-two-plus': [18500n, 25500n],
}

function cumulativeTax(gross: bigint, prior: bigint, withheld: bigint, month: bigint, band: Input['fs4Band']) {
  const [first, second] = thresholds[band]
  // Keep the projection as a fraction: annualised pay = 12 * YTD / month.
  // Multiplying each annual band limit by month cancels the later de-annualisation.
  const projected = 12n * (prior + gross)
  const excess = (euros: bigint) => max(0n, projected - euros * 100n * month)
  const taxNumerator = 15n * excess(first) + 10n * excess(second) + 10n * excess(60000n)
  const liability = max(0n, taxNumerator - withheld * 1200n)
  const capped = min(liability, gross * 600n)
  // Rule 6(3): exactly 50 euro cents rounds DOWN, only a larger fraction rounds up.
  return ((capped + 59999n) / 120000n) * 100n
}

function mondays(month: number): bigint {
  const weekday = new Date(Date.UTC(2026, month - 1, 1)).getUTCDay()
  const firstMonday = 1 + (8 - weekday) % 7
  const days = new Date(Date.UTC(2026, month, 0)).getUTCDate()
  return BigInt(1 + Math.floor((days - firstMonday) / 7))
}

export function malta(input: Input) {
  const gross = cents(input.gross)
  const weekly = cents(input.weeklyBasicWage)
  const prior = cents(input.priorMainEmoluments)
  const withheld = cents(input.priorFssWithheld)
  const month = Number(input.payPeriod.slice(-2))
  if (input.birthDate < '1962-01-01' || input.birthDate > '2008-' + input.payPeriod.slice(-2) + '-01') {
    return unsupported('Only employees born from 1962 and aged at least 18 throughout this pay month are supported.')
  }
  if (weekly < 10n || weekly > rounded(gross * 12n, 52n)) {
    return unsupported('Weekly basic wage must be at least EUR 0.10 and consistent with gross monthly earnings.')
  }
  if ((month === 1 && (prior !== 0n || withheld !== 0n)) || (month > 1 && prior === 0n)
    || withheld * 2n > prior || withheld % 100n !== 0n) {
    return unsupported('Prior main earnings and whole-euro withholding must match the monthly cumulative FSS profile.')
  }
  const lowWage = weekly <= 22944n
  if (lowWage === (input.categoryBElection === 'not-applicable')) {
    return unsupported('Class B wages require a standard or pro-rata election. Other wages require not-applicable.')
  }
  const weeks = mondays(month)
  const standard = lowWage ? 2294n : min(rate(weekly, 1000n), 5593n)
  const employeeWeekly = input.categoryBElection === 'pro-rata' ? rate(weekly, 1000n) : standard
  const maternity = lowWage ? 69n : min(rate(weekly, 30n), 168n)
  const tax = cumulativeTax(gross, prior, withheld, BigInt(month), input.fs4Band)
  if (tax * 2n > gross) return unsupported('Whole-euro FSS rounding would exceed the 50% cash limit.')
  return result('MT-2026-FSS-v1', gross, 'fss', tax, { class1: employeeWeekly * weeks },
    { class1: standard * weeks, maternityLeaveFund: maternity * weeks })
}
