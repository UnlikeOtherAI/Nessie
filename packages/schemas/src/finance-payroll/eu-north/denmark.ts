import { z } from 'zod'
import { amount, basisPoints, cents, common, payDate, positive, result, unsupported } from './money.js'

export const DenmarkPayrollSchema = z.object({
  ...common, country: z.literal('DK'), currency: z.literal('DKK'), payFrequency: z.literal('monthly'),
  privateSectorAtpA: z.literal(true).describe('Private employer paying ATP A for a monthly-paid employee.'),
  taxRounding: z.literal('ore').describe('Employer uses the exact-øre payslip method.'),
  birthYear: z.number().int().min(1900).max(2008).describe('Year of birth. Adult AM liability throughout 2026.'),
  atpHours: z.number().finite().min(0).max(744).describe('ATP-creditable hours for the month, including paid absences.'),
  cardEffectiveFrom: payDate.describe('Start of the current 2026 eSkattekort for this employment.'),
  card: z.enum(['main', 'secondary']),
  withholdingPercent: z.number().int().min(0).max(100).describe('Withholding percentage on the current eSkattekort.'),
  availableAllowance: amount.describe('Allowance available for this payment, including valid carryover. Zero on bikort.'),
  employeePension: amount.describe('Employee share of deductible employer-administered pension, excluding ATP.'),
  employerPension: amount.describe('Employer share of the pension for this payment, excluding ATP.'),
  employerAllocations: z.object({
    aub: amount.describe('AUB training contribution after applicable employer headcount deductions.'),
    aes: amount.describe('AES occupational disease contribution for the industry code.'),
    barsel: amount.describe('Private maternity scheme amount, including applicable Barsel.dk charge.'),
    financing: amount.describe('Finansieringsbidrag for this payment.'),
    holidayFundAdmin: amount.describe('Lønmodtagernes Feriemidler administration.'),
    feriekontoAdmin: amount.describe('FerieKonto administration if the employer reports for this month.'),
    apprenticeshipAub: amount.describe('Allocated Læreplads-AUB charge if applicable.'),
    accidentInsurance: amount.describe('Allocated compulsory occupational accident insurance premium.'),
  }).strict().describe('Actual allocations for this employee and pay period from employer scheme and insurance records.'),
}).strict()

export function denmark(input: z.infer<typeof DenmarkPayrollSchema>) {
  if (input.cardEffectiveFrom > input.payDate) return unsupported('The Danish tax card is not effective on payday.')
  const allowance = cents(input.availableAllowance)
  if (input.card === 'secondary' && allowance !== 0n) return unsupported('A secondary card has no allowance.')
  const gross = cents(input.gross)
  const hours = input.atpHours
  const atp = hours >= 117 ? 9900n : hours >= 78 ? 6600n : hours >= 39 ? 3300n : 0n
  const pension = cents(input.employeePension)
  const base = gross - atp - pension
  if (base < 0n) return unsupported('ATP and pension exceed gross pay.')
  const am = basisPoints(base, 800n)
  const aTax = basisPoints(positive(base - am - allowance), BigInt(input.withholdingPercent) * 100n)
  const allocations = Object.fromEntries(Object.entries(input.employerAllocations).map(([k, v]) => [k, cents(v)]))
  return result('DK-2026-ore-atp-a-v1', gross, {
    incomeTax: { amBidrag: am, aTax }, employeeContributions: { atp, pension },
    employerContributions: { atp: atp * 2n, pension: cents(input.employerPension), ...allocations },
  })
}
