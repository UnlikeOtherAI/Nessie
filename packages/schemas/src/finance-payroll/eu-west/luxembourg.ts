import { z } from 'zod'
import { classOne, classOneA, classTwo } from './lu-monthly-table.js'
import { amount, attest, calculated, cents, charge, common, employee, employer, percentage, tax, unsupported } from './shared.js'

const tables = { '1': classOne, '1a': classOneA, '2': classTwo }
const mutualityRates = { '1': 23n, '2': 95n, '3': 156n, '4': 266n }
const accidentRates = { '0.85': '0.5525', '1': '0.65', '1.1': '0.715', '1.3': '0.845', '1.5': '0.975' }
export const luxembourgSchema = z.object({
  ...common,
  gross: common.gross.describe('Gross monthly cash wage in EUR. Supported range 6,667–10,000 inclusive.'),
  country: z.literal('LU'), regime: z.literal('principal-card-monthly-scale'),
  taxClass: z.enum(['1', '1a', '2']).describe('Class on current ACD principal card using the monthly scale.'),
  cardDeduction: amount.describe('Total monthly deductions entered on that card, in EUR.'),
  hoursReported: z.number().int().min(150).max(200).describe('CCSS hours for the month. Full dependency allowance from 150 hours.'),
  mutualityClass: z.enum(['1', '2', '3', '4']).describe('Current employer mutuality class.'),
  accidentFactor: z.enum(['0.85', '1', '1.1', '1.3', '1.5']).describe('Current AAA bonus-malus multiplier.'),
  occupationalHealth: z.literal('service-de-sante-multisectoriel'),
  noAdjustments: attest('Only ordinary health, pension, dependency, mutuality, accident and STM contributions. No surcharge, relief or annual Chamber of Employees deduction on this payslip.'),
  noOtherTaxEntries: attest('No CIM, other card credits, annual adjustment, flat rate or additional withholding.'),
}).strict()

export function luxembourg(input: z.infer<typeof luxembourgSchema>) {
  const g = cents(input.gross)
  if (g < 666700n || g > 1000000n) return unsupported('LU supports EUR 6,667–10,000 monthly, outside the salary-credit range.')
  const health = charge(g, 280n)
  const sickness = charge(g, 25n)
  const pension = charge(g, 850n)
  const semiNet = g - health - sickness - pension - cents(input.cardDeduction)
  if (semiNet < 500000n || semiNet >= 900500n) return unsupported('LU monthly semi-net wage falls outside the verified withholding rows.')
  const row = tables[input.taxClass][Number((semiNet - 500000n) / 500n)]
  if (row === undefined) return unsupported('No verified Luxembourg salary table row.')
  const allowance = input.payDate < '2026-06-01' ? 67593n : 69283n
  return calculated('LU-principal-monthly-2026-v1', g, [
    tax('rts', BigInt(row)), employee('health-care', health), employee('sickness-cash', sickness),
    employee('pension', pension), employee('dependency', charge(g - allowance, 140n)),
    employer('health-care', health), employer('sickness-cash', sickness), employer('pension', pension),
    employer('mutuality', charge(g, mutualityRates[input.mutualityClass])),
    employer('accident', percentage(g, accidentRates[input.accidentFactor])), employer('stm', charge(g, 14n)),
  ])
}
