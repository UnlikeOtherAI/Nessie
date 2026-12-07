import { z } from 'zod'
import { calculated, cents, euros, exactRate, ordinaryMonth, unsupported } from './common.js'

export const PortugalPayrollInput = z.object({
  ...ordinaryMonth, country: z.literal('PT'), residence: z.literal('PT-mainland'),
  workRegion: z.literal('PT-mainland'), sector: z.literal('private-for-profit-software'),
  insuranceClass: z.literal('general-11-23.75').describe('Confirm the Segurança Social general employee class.'),
  accidentInsurancePremium: euros.describe('Employer’s insurer-confirmed premium including charges allocated to this pay.'),
  fgctPaymentDue: z.literal(false).describe('Confirm that the employer owes no current FGCT payment for this pay period.'),
  salarySchedule: z.literal('14-separate').describe('Holiday and Christmas salaries are paid separately in full.'),
  fullTime: z.literal(true), household: z.enum(['unmarried', 'married-two-earners']),
  dependants: z.number().int().min(0).max(2),
  disabledDependants: z.number().int().min(0).max(2).describe('Eligible dependants with certified disability of at least 60%.'),
  disabilityMultiplier: z.literal(1).describe('Ordinary disability allowance per dependant, with no higher multiplier elected.'),
  employeeDisability: z.literal(false), specialTaxRegime: z.literal(false)
    .describe('No IRS Jovem, returning-resident, non-habitual resident or other special tax treatment.'),
}).strict()

// Circular 1/2026, Tables I and II share the same marginal rates and base abatements.
const fixedBands: ReadonlyArray<readonly [bigint, bigint, bigint]> = [
  [115400n, 1570n, 9471n], [121200n, 2120n, 15818n], [181900n, 2410n, 19333n],
  [211900n, 3110n, 32066n], [249900n, 3490n, 40119n], [330500n, 3836n, 48766n],
  [554700n, 3969n, 53162n], [2022100n, 4495n, 82340n],
]

function withholding(gross: bigint, allowance: bigint) {
  if (gross <= 92000n) return 0n
  let numerator: bigint
  // Keep the two variable abatements exact down to one millionth of a cent.
  if (gross <= 104200n) numerator = 1250n * (100n * gross - 260n * (127385n - gross))
  else if (gross <= 110800n) numerator = 1570n * (100n * gross - 135n * (155483n - gross))
  else {
    const [, rate, abatement] = fixedBands.find(([limit]) => gross <= limit) ?? [0n, 4717n, 127231n]
    numerator = (gross * rate - abatement * 10000n) * 100n
  }
  numerator -= allowance * 1000000n
  // CIRS art. 99-E floors the final withholding to whole euros.
  return numerator > 0n ? (numerator / 100000000n) * 100n : 0n
}

export function portugalPayroll(input: z.infer<typeof PortugalPayrollInput>) {
  if (input.disabledDependants > input.dependants) return unsupported('Disabled dependants cannot exceed the number of dependants.')
  const gross = cents(input.gross)
  if (gross < 92000n) return unsupported('Full-month salary is below the mainland 2026 minimum of EUR 920.')
  const premium = cents(input.accidentInsurancePremium)
  if (premium === 0n) return unsupported('Enter the employer’s positive insurance premium allocated to this pay.')
  const employee = exactRate(gross, 1100n)
  const employer = exactRate(gross, 2375n)
  if (employee === undefined || employer === undefined) return unsupported('Social Security requires sub-cent settlement rounding for this base.')
  const married = input.household === 'married-two-earners'
  const allowance = BigInt(input.dependants) * (married ? 2143n : 3429n)
    + BigInt(input.disabledDependants) * (married ? 4241n : 8482n)
  return calculated('pt-mainland-2026-tables-i-ii-v1', gross, 'irsWithholding', withholding(gross, allowance),
    { socialSecurity: employee }, { socialSecurity: employer, workAccidentInsurance: premium })
}
