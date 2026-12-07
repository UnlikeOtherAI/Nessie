import { z } from 'zod'
import { amount, cents, common, result, unsupported } from './money.js'
import { monthlyColumnOne } from './sweden-tables.js'

export const SwedenPayrollSchema = z.object({
  ...common, country: z.literal('SE'), currency: z.literal('SEK'), payFrequency: z.literal('monthly'),
  birthYear: z.number().int().min(1960).max(2002).describe('Full-rate employee outside the temporary youth reductions.'),
  taxTable: z.number().int().min(29).max(42).describe('2026 general monthly table assigned by Skatteverket.'),
  primaryIncomeColumnOne: z.literal(true).describe('Main wage, column 1, no special withholding decision.'),
  fullEmployerRate: z.literal(true).describe('Full 31.42% liability, no regional, research or other relief.'),
  wholeMonthlyWage: z.literal(true).describe('This employee has one wage payment this month.'),
  noPriorUnassessedPay: z.literal(true).describe('No earlier exempt or unassessed pay that now needs back assessment.'),
  noOccupationalPremiums: z.literal(true).describe('No contractual pension, agreements or supplementary premiums due.'),
  employerMonthBaseBefore: amount.describe('Whole SEK already in the full-rate contribution group this month.'),
}).strict()

export function sweden(input: z.infer<typeof SwedenPayrollSchema>) {
  const gross = cents(input.gross)
  const prior = cents(input.employerMonthBaseBefore)
  if (gross % 100n || prior % 100n) return unsupported('This policy requires whole SEK salary and contribution bases.')
  const kronor = Number(gross / 100n)
  if (kronor < 1000 || kronor > 80000) return unsupported('Fixed-amount tax table scope is SEK 1,000–80,000 monthly.')
  const index = kronor <= 2000 ? 0 : kronor <= 20000
    ? Math.ceil((kronor - 2000) / 100) : 180 + Math.ceil((kronor - 20000) / 200)
  const tax = monthlyColumnOne[input.taxTable]?.[index]
  if (tax === undefined) return unsupported('There is no 2026 table entry for this salary.')
  const fee = (base: bigint) => (base / 100n * 3142n / 10000n) * 100n
  return result('SE-2026-skvfs-2025-20-col1-v1', gross, {
    incomeTax: { preliminaryTax: BigInt(tax) * 100n }, employeeContributions: {},
    employerContributions: { arbetsgivaravgifter: fee(prior + gross) - fee(prior) },
  })
}
