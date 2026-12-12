import { z } from 'zod'
import { calculated, cents, euros, ordinaryMonth, unsupported } from './common.js'

export const ItalyPayrollInput = z.object({
  ...ordinaryMonth, country: z.literal('IT'), residence: z.literal('IT'), workCountry: z.literal('IT'),
  sector: z.literal('private-household').describe('Private individual employing domestic staff outside a trade or profession.'),
  contract: z.literal('CCNL-domestic-indefinite-non-live-in'), salarySchedule: z.literal('13-separate'),
  insuranceClass: z.literal('INPS-with-CUAF'), contributionIncentiveForRetirementDeferral: z.literal(false),
  collectEmployeeShare: z.literal(true).describe('Employee shares of INPS and CAS.SA.COLF are deducted on this payslip.'),
  hourlyGross: euros.describe('Agreed ordinary cash wage per hour, excluding the separate 13th salary.'),
  paidHours: z.number().int().min(1).max(184).describe('Whole ordinary hours paid and subject to INPS and CAS.SA.COLF for this payslip.'),
  minimumWeeklyHours: z.number().int().min(25).max(40)
    .describe('Lowest number of paid hours for this employer in any contribution week covered by the payslip.'),
  additionalContractContributions: z.literal(false).describe('Only the standard CCNL contractual assistance charges apply.'),
}).strict()

export function italyPayroll(input: z.infer<typeof ItalyPayrollInput>) {
  const gross = cents(input.gross)
  const hours = BigInt(input.paidHours)
  if (input.paidHours < 4 * input.minimumWeeklyHours) return unsupported('Hours do not cover four weeks at the declared weekly minimum.')
  if (cents(input.hourlyGross) < 1500n || gross !== hours * cents(input.hourlyGross)) {
    return unsupported('This policy requires at least EUR 15 per hour and gross equal to ordinary hourly pay times paid hours.')
  }
  // 2026 INPS Table A, over 24 hours/week, with CUAF: EUR 1.24 including the employee's EUR 0.31.
  return calculated('it-household-cuaf-2026-v1', gross, 'irpefWithheldByPrivateHousehold', 0n,
    { inpsDomestic: hours * 31n, cassaColf: hours * 2n },
    { inpsDomestic: hours * 93n, cassaColf: hours * 4n })
}
