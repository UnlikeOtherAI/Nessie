import { z } from 'zod/v4'

// Check the complete input before converting to cents. No amount passes through a floating-point number.
const decimal = z.string().max(21).regex(/^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,2})?$(?![\s\S])/, { abort: true })
  .transform(value => {
    const [units, fraction = ''] = value.split('.')
    return BigInt(units!) * 100n + BigInt(fraction.padEnd(2, '0'))
  })

const ordinary = 'I confirm this resident employee has one domestic private employer and one cash salary payment ' +
  'for a full month of 2026 work. Employment, tax and social insurance are domestic. The employee is below ' +
  'pension age throughout 2026. There are no benefits, absences, special reliefs, supplementary payments, ' +
  'arrears or special insurance rates.'
const profile = (terms: string) => z.literal('resident-single-employer-full-month').describe(ordinary + ' ' + terms)
const common = {
  gross: decimal.pipe(z.bigint().positive()).describe('Gross monthly salary in the specified currency.'),
  payDate: z.iso.date().regex(/^2026-/).length(10).describe('Actual payment date in 2026 (YYYY-MM-DD).'),
}

const estonia = z.strictObject({
  ...common, country: z.literal('EE'), currency: z.literal('EUR'),
  profile: profile('This employer owes ordinary social tax with the full monthly floor and unemployment premiums.'),
  basicExemption: decimal.pipe(z.bigint().max(70_000n)).describe(
    'Monthly basic exemption in the written application, from EUR 0 to 700. Enter 0 without an application.'),
  pensionPercent: z.union([z.literal(0), z.literal(2), z.literal(4), z.literal(6)]).describe(
    'Registered second-pillar percentage effective on the pay date. Enter 0 for a non-participant.'),
})

const latvia = z.strictObject({
  ...common, country: z.literal('LV'), currency: z.literal('EUR'),
  profile: profile('Full insurance and the monthly business risk duty apply. There is no higher withholding ' +
    'election or quarterly minimum contribution adjustment. Tax-book entries apply for the entire month.'),
  taxBookFiled: z.boolean().describe('Is the electronic salary tax book filed with this employer?'),
  dependants: z.int().nonnegative().describe('Number of dependants registered for relief here for the full month.'),
  priorSocialBase: decimal.describe('2026 social insurance base before this payment, in EUR.'),
})

const lithuania = z.strictObject({
  ...common, country: z.literal('LT'), currency: z.literal('EUR'),
  profile: profile('Both employer funds apply. The employee has standard NPD eligibility and no election for ' +
    'higher withholding. This salary is the only income counted toward the annual progressive bands.'),
  applyNpd: z.boolean().describe('Has the employee requested the full ordinary monthly NPD allowance here?'),
  pensionParticipant: z.boolean().describe('Is the additional 3% pension contribution payable for this month?'),
  priorGross: decimal.describe('Total gross salary received earlier in 2026, in EUR.'),
  contract: z.enum(['permanent', 'fixed-term']).describe('Employment contract used for unemployment insurance.'),
  accidentGroup: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).describe(
    'Employer accident-insurance group assigned by Sodra for this month.'),
})

const poland = z.strictObject({
  ...common, country: z.literal('PL'), currency: z.literal('PLN'),
  profile: profile('The employee works full time under an employment contract and pays ordinary PIT. ' +
    'There are no PIT exemptions, preferential joint assessment, increased withholding, bridging pension ' +
    'fund or employer fund exemptions. FP, FS and FGŚP are payable at their ordinary rates.'),
  pit2Reduction: z.union([z.literal(0), z.literal(100), z.literal(150), z.literal(300)]).describe(
    'Monthly PIT-2 tax reduction allocated here in PLN. Enter 0 without an allocation.'),
  expenseAllowance: z.union([z.literal(0), z.literal(250), z.literal(300)]).describe(
    'Applicable monthly employment expense deduction in PLN (waived, ordinary, or qualifying commuter).'),
  priorTaxableIncome: decimal.describe('Taxable employment income with this payer before this payslip in 2026 (PLN).'),
  priorPensionBase: decimal.pipe(z.bigint().max(28_260_000n)).describe(
    '2026 pension and disability contribution base already used before this payment (PLN 0 to 282600).'),
  accidentPercent: decimal.pipe(z.bigint().min(67n).max(333n)).describe(
    'Assigned employer accident rate on the pay date, in percent. Supported unadjusted range is 0.67 to 3.33.'),
  ppkParticipation: z.literal('none').describe('No PPK contributions due or employer PPK income taxable this month.'),
})

export const BalticPayrollInput = z.discriminatedUnion('country', [estonia, latvia, lithuania, poland])
export type EePay = z.output<typeof estonia>
export type LvPay = z.output<typeof latvia>
export type LtPay = z.output<typeof lithuania>
export type PlPay = z.output<typeof poland>

const jsonInput = (schema: z.ZodObject) => z.toJSONSchema(schema, { io: 'input' })
export const euBalticPayrollInputSchemas = {
  EE: jsonInput(estonia), LV: jsonInput(latvia), LT: jsonInput(lithuania), PL: jsonInput(poland),
}
