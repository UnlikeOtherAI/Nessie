import { z } from 'zod'
import { attest, calculated, cents, charge, common, employee, employer, percentage, rate, tax, unsupported } from './shared.js'

export const franceSchema = z.object({
  ...common,
  gross: common.gross.describe('Gross monthly cash wage in EUR. Supported range 6,500–10,000 inclusive.'),
  country: z.literal('FR'), regime: z.literal('general-non-cadre-cdi'),
  location: z.literal('metropolitan-outside-alsace-moselle'),
  firstPayrollThisYear: attest('First insured monthly payroll at the sole employer this year. Full-time with the full monthly social ceiling.'),
  smallEmployer: attest('Fewer than 11 employees, ordinary private commercial employer, liable for VAT and apprenticeship tax.'),
  pension: z.literal('agirc-arrco-standard-60-40'),
  healthCover: z.literal('valid-mutuelle-waiver-no-premiums').describe('Documented waiver with no health payment or supplementary insurance.'),
  noReliefs: attest('Standard rates. No reductions, exemptions, apprenticeship offset, transport or sector-specific levies.'),
  noOtherDues: attest('No other payslip levy, annual apprenticeship balance due, additional pension or collective-agreement charge.'),
  atMpRate: rate.describe('Current occupational accident / disease rate (%) notified for this establishment.'),
  pasRate: rate.refine(v => (v.split('.')[1]?.length ?? 0) <= 1, 'Enter the official PAS rate to one decimal place.')
    .describe('Current personalized DGFiP withholding rate (%), including an explicit notified zero.'),
}).strict()

export function france(input: z.infer<typeof franceSchema>) {
  const g = cents(input.gross)
  if (g < 650000n || g > 1000000n) return unsupported('FR supports full monthly wages of EUR 6,500–10,000 above the RGDU limit.')
  if (!/[1-9]/.test(input.atMpRate)) return unsupported('An occupational-risk contribution rate is required.')
  const ceiling = 400500n
  const excess = g - ceiling
  const csgBase = charge(g, 9825n)
  const deductible = [
    employee('old-age-capped', charge(ceiling, 690n)), employee('old-age-uncapped', charge(g, 40n)),
    employee('agirc-arrco-t1', charge(ceiling, 315n)), employee('agirc-arrco-t2', charge(excess, 864n)),
    employee('ceg-t1', charge(ceiling, 86n)), employee('ceg-t2', charge(excess, 108n)),
    employee('cet', charge(g, 14n)), employee('csg-deductible', charge(csgBase, 680n)),
  ]
  const taxable = g - deductible.reduce((sum, line) => sum + line.cents, 0n)
  return calculated('FR-general-2026-v1', g, [
    ...deductible, employee('csg-nondeductible', charge(csgBase, 240n)), employee('crds', charge(csgBase, 50n)),
    tax('pas', percentage(taxable, input.pasRate)), employer('health', charge(g, 1300n)),
    employer('family', charge(g, 525n)), employer('autonomy', charge(g, 30n)),
    employer('old-age-capped', charge(ceiling, 855n)), employer('old-age-uncapped', charge(g, 211n)),
    employer('at-mp', percentage(g, input.atMpRate)), employer('fnal', charge(ceiling, 10n)),
    employer('agirc-arrco-t1', charge(ceiling, 472n)), employer('agirc-arrco-t2', charge(excess, 1295n)),
    employer('ceg-t1', charge(ceiling, 129n)), employer('ceg-t2', charge(excess, 162n)),
    employer('cet', charge(g, 21n)), employer('unemployment', charge(g, 400n)),
    employer('ags', charge(g, 25n)), employer('social-dialogue', percentage(g, '0.016')),
    employer('training', charge(g, 55n)), employer('apprenticeship-monthly', charge(g, 59n)),
  ])
}
