import { z } from 'zod'
import { amount, attest, calculated, cents, charge, common, employee, employer, halfUp, tax, unsupported } from './shared.js'

export const belgiumSchema = z.object({
  ...common,
  gross: common.gross.describe('Gross monthly cash wage in EUR. Supported range 6,500–8,000 inclusive.'),
  payDate: common.payDate.describe('Payment date in January, February or March 2026.'),
  country: z.literal('BE'), regime: z.literal('dmfa-010-495-cp200'),
  household: z.literal('joint-assessment-spouse-earned-net-over-290').describe('Spouse earns over EUR 290 net/month under Annex III §11.'),
  noTaxAdjustments: attest('No dependants, disability, additional withholding, reductions, group insurance or work bonus.'),
  smallEmployer: attest('Commercial employer under 10 employees, FFE type 809/0 and special FFE type 810/0.'),
  confirmedCodes: attest('The applicable employer codes on this wage are 495/0, 255/0, 256/0, 809/0, 810/0, '
    + '831/0, 859/0 and, if selected, 852/0. No other employer contribution, exemption or reduction applies.'),
  owes852: z.boolean().describe('Is the 852/0 risk-group levy due on this wage under the employer’s ONSS classification?'),
  owes859: attest('The ordinary 859/0 temporary unemployment levy applies, without a ministerial exemption.'),
  accidentInsurance: amount.refine(v => /[1-9]/.test(v), 'A positive insurer-assessed premium is required.')
    .describe('Actual employer work-accident insurance premium allocated to this wage, in EUR.'),
  steadyQuarter: attest('Same regular monthly gross throughout the full quarter. No other wages or quarterly regularisation.'),
}).strict()

export function belgium(input: z.infer<typeof belgiumSchema>) {
  if (input.payDate >= '2026-04-01') return unsupported('BE employer contribution codes are verified for 2026 Q1 only.')
  const g = cents(input.gross)
  if (g < 650000n || g > 800000n) return unsupported('BE supports regular monthly wages of EUR 6,500–8,000.')
  const onss = charge(g, 1307n)
  // Annex III §§25–32, 42. All admitted wages reach the expense cap and the final band.
  const annualBase = (g - onss) * 12n - 607000n
  const annualTax = 2032038n + charge(annualBase - 5105000n, 5350n) - 298798n
  return calculated('BE-dmfa-010-495-2026Q1-v1', g, [
    employee('onss-495', onss), employee('special-social-security', 5164n), tax('precompte', halfUp(annualTax, 12n)),
    employer('onss-495-including-wage-moderation', charge(g, 2500n)), employer('onss-255', charge(g, 2n)),
    employer('onss-256', charge(g, 1n)), employer('ffe-809', charge(g, 34n)), employer('ffe-810', charge(g, 10n)),
    employer('cp200-831', charge(g, 23n)), employer('onss-852', input.owes852 ? charge(g, 10n) : 0n),
    employer('onss-859', charge(g, 10n)),
    employer('work-accident-insurer', cents(input.accidentInsurance)),
  ])
}
