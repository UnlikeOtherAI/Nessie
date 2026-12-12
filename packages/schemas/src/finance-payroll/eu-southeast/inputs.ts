import { z } from 'zod'

const amount = z.string().regex(/^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,2})?$(?![\s\S])/, 'Expected EUR to cent precision')
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$(?![\s\S])/).refine(value => {
  const parsed = new Date(value + 'T00:00:00Z')
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}, 'Expected a real calendar date')

const common = {
  currency: z.literal('EUR').describe('Payment currency'),
  gross: amount.describe('Gross cash earnings for this pay period, in EUR'),
  payDate: date.describe('Payment date in 2026'),
  payPeriod: z.string().regex(/^2026-(?:0[1-9]|1[0-2])$(?![\s\S])/)
    .describe('Full calendar month worked, YYYY-MM, paid within that month'),
}

export const euSoutheastPayrollSchemas = {
  BG: z.object({
    ...common,
    country: z.literal('BG'),
    profile: z.literal('resident-private-category-3-full-month').describe(
      'Confirm Bulgarian resident, domestic private-sector category III contract, full-time for the whole month. '
      + 'One job and insurance basis, ordinary EUR salary only, full social and health coverage. '
      + 'No reliefs, adjusted bases, other deductions, leave, benefits, special funds or annual tax reconciliation.'),
    economicActivity: z.enum(['62', '63', '69']).describe('Employer economic activity code, IT, IT infrastructure, or legal/accounting'),
    occupationGroup: z.number().int().min(1).max(9).describe('Occupational qualification group 1–9 in Annex 1/1A'),
    pensionCoverage: z.enum(['universal-fund', 'state-only']).describe(
      'Confirmed coverage: universal pension fund for post-1959 births, or state only for pre-1960 births or Article 4b election'),
  }).strict(),
  CY: z.object({
    ...common,
    country: z.literal('CY'),
    profile: z.literal('resident-private-fixed-12-salaries').describe(
      'Confirm Cyprus-resident, fully insured ordinary private employee below pension age, one employer, '
      + '12 equal monthly cash salaries for all of 2026. Sole worldwide income. No bonuses, benefits, other funds, '
      + 'industry-specific levies, exemptions, interruptions, deductions or adjustments.'),
    holidayFund: z.literal('approved-exemption').describe('Employer has an approved Central Holiday Fund exemption'),
    td59: z.literal('salary-si-ghs-only').describe(
      'Current signed TD59: salary only, claiming only mandatory Social Insurance and GHS, no other income or relief'),
  }).strict(),
  MT: z.object({
    ...common,
    country: z.literal('MT'),
    profile: z.literal('resident-private-monthly-cumulative-fss').describe(
      'Confirm resident insured adult non-student at one private employer since 1 January. Monthly cumulative '
      + 'main-income FSS, current signed FS4, no changes of status. All pay is ordinary taxable cash. '
      + 'All Mondays worked or insurable, both Class 1 shares and maternity levy due, no special rates, '
      + 'rebates, fringe benefits, other deductions or adjustments.'),
    fs4Band: z.enum(['single', 'married', 'married-one-child', 'married-two-plus',
      'parent', 'parent-one-child', 'parent-two-plus']).describe('Approved 2026 FS4 main-income election, boxes B1–B7'),
    birthDate: date.describe('Date of birth for Class 1 cohort and age eligibility'),
    weeklyBasicWage: amount.describe('Basic weekly wage or weekly equivalent of basic monthly salary, excluding additions'),
    priorMainEmoluments: amount.describe('2026 main emoluments before this pay period, including taxable additions'),
    priorFssWithheld: amount.describe('2026 cumulative main FSS actually withheld before this period'),
    categoryBElection: z.enum(['standard', 'pro-rata', 'not-applicable']).describe(
      'At basic weekly wages up to EUR 229.44 select the employee’s Class B election; above this select not-applicable'),
  }).strict(),
}
