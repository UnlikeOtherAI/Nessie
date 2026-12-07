import { z } from 'zod'
import { amount, basisPoints, cents, common, min, nearest, payDate, percent, positive, result } from './money.js'
import { scaled, unsupported } from './money.js'

export const FinlandPayrollSchema = z.object({
  ...common, country: z.literal('FI'), currency: z.literal('EUR'), payFrequency: z.literal('monthly'),
  privateSectorTyel: z.literal(true).describe('Ordinary mainland private-sector contract employer under TyEL.'),
  nonOwner: z.literal(true).describe('Employee has no ownership interest and is not a seafarer.'),
  ageThroughoutMonth: z.number().int().min(18).max(64).describe('Age within 18–64 for the entire pay month.'),
  fullMonthlyWage: z.literal(true).describe('One payment covers the entire monthly pensionable wage.'),
  cardEffectiveFrom: payDate, basePercent: percent, additionalPercent: percent,
  cardCeiling: amount.describe('Income ceiling on the current wage tax card.'),
  priorCardWages: amount.describe('Prior wages from this payer during the current card validity period.'),
  employerPriorAnnualWages: amount.describe('Prior ordinary unemployment-insurable wages across this employer in 2026.'),
  employerPensionPercent: percent.describe('Actual employer-only TyEL rate from the insurance contract.'),
  accidentPercent: percent.describe('Actual occupational accident and disease rate from the employer policy.'),
  groupLifePercent: percent.describe('Actual group life rate under the agreement, or zero if inapplicable.'),
}).strict()

export function finland(input: z.infer<typeof FinlandPayrollSchema>) {
  const gross = cents(input.gross)
  if (gross < 7172n) return unsupported('Monthly earnings below the insured TyEL pay range.')
  if (input.cardEffectiveFrom > input.payDate) return unsupported('The Finnish wage card is not effective on payday.')
  const prior = cents(input.employerPriorAnnualWages)
  if (cents(input.priorCardWages) > prior) return unsupported('Card wages exceed the employer’s prior annual wages.')
  if (prior + gross <= 150000n) return unsupported('Annual employer wages have not yet exceeded EUR 1,500.')
  const pensionRate = scaled(input.employerPensionPercent, 4)
  const accidentRate = scaled(input.accidentPercent, 4)
  if (!pensionRate || !accidentRate) return unsupported('Positive employer TyEL and accident premiums are required.')
  const lowerRate = scaled(input.basePercent, 4)
  const upperRate = scaled(input.additionalPercent, 4)
  if (lowerRate > upperRate) return unsupported('Ordinary card requires additional rate at least equal to base rate.')
  const lower = min(gross, positive(cents(input.cardCeiling) - cents(input.priorCardWages)))
  const withholding = nearest(lower * lowerRate + (gross - lower) * upperRate, 1000000n)
  const lowPayroll = min(gross, positive(250950000n - prior))
  return result('FI-2026-tyel-card-v1', gross, {
    incomeTax: { withholding },
    employeeContributions: { tyel: basisPoints(gross, 730n), unemployment: basisPoints(gross, 89n) },
    employerContributions: {
      health: basisPoints(gross, 191n), tyel: nearest(gross * pensionRate, 1000000n),
      unemployment: nearest(lowPayroll * 31n + (gross - lowPayroll) * 123n, 10000n),
      accident: nearest(gross * accidentRate, 1000000n),
      groupLife: nearest(gross * scaled(input.groupLifePercent, 4), 1000000n),
    },
  })
}
