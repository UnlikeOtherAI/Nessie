import { z } from 'zod'
import { withoutCredit, withCredit } from './nl-monthly-table.js'
import { attest, calculated, cents, charge, common, employer, percentage, rate, tax, unsupported } from './shared.js'

export const netherlandsSchema = z.object({
  ...common,
  gross: common.gross.describe('Gross monthly cash wage in EUR. Supported range 2,400–6,500 inclusive.'),
  country: z.literal('NL'), regime: z.literal('white-monthly-resident-under-aow'),
  firstInsurancePeriod: attest('First full monthly insured wage period this year at this employer. All prior cumulative bases are zero.'),
  fullInsurance: attest('Full Dutch wage tax, national insurance, employee insurance and employer Zvw apply. The employer is publicly insured for WGA and ZW.'),
  wageTaxCredit: z.boolean().describe('Has the employee elected loonheffingskorting at this employer?'),
  awf: z.enum(['low', 'high']).describe('Applicable AWf class after contract and revision rules.'),
  aof: z.enum(['low', 'high']).describe('Applicable Aof class from the employer classification.'),
  whkRate: rate.describe('Combined employer Whk percentage from the current decision or notice.'),
  noWhkRecovery: attest('Employer bears the full Whk premium. No WGA recovery from the employee.'),
  noAdditionalDues: attest('No pension fund, PAWW, collective agreement or other premium, benefit, exemption or deduction.'),
}).strict()

export function netherlands(input: z.infer<typeof netherlandsSchema>) {
  const g = cents(input.gross)
  if (g < 240000n || g > 650000n) return unsupported('NL supports monthly taxable and insured wages of EUR 2,400–6,500.')
  const table = input.wageTaxCredit ? withCredit : withoutCredit
  const withholding = table[Number((g - 239850n) / 450n)]
  if (withholding === undefined) return unsupported('No verified Dutch white monthly wage table row.')
  return calculated('NL-white-monthly-2026-v1', g, [
    tax('loonbelasting-premie-volksverzekeringen', BigInt(withholding)),
    employer('awf', charge(g, input.awf === 'low' ? 274n : 774n)),
    employer('aof', charge(g, input.aof === 'low' ? 627n : 763n)),
    employer('wko', charge(g, 50n)), employer('whk', percentage(g, input.whkRate)),
    employer('zvw', charge(g, 610n)),
  ])
}
