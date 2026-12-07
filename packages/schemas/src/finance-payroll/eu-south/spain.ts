import { z } from 'zod'
import { calculated, cents, exactRate, ordinaryMonth, unsupported } from './common.js'

export const SpainPayrollInput = z.object({
  ...ordinaryMonth, country: z.literal('ES'), residence: z.literal('ES-MD'), workRegion: z.literal('ES-MD'),
  sector: z.literal('CNAE-62').describe('Employer registered for software programming or IT consultancy (CNAE 62).'),
  accidentTariff: z.literal('CNAE-62').describe('The employee is insured at the CNAE 62 tariff, 0.80% IT and 0.70% IMS.'),
  contributionGroup: z.number().int().min(1).max(7).describe('Monthly General Regime contribution group.'),
  contract: z.literal('permanent-full-time'), salarySchedule: z.literal('12-equal-including-extras'),
  fixedFullYearPay: z.literal(true).describe('One employer throughout 2026, with 12 equal cash payments.'),
  ageAtYearEnd: z.number().int().min(18).max(64),
  familySituation: z.literal('modelo-145-situation-3'), qualifyingRelatives: z.literal(0)
    .describe('No eligible children or ascendants.'),
  disability: z.literal(false), maintenancePayments: z.literal(false), geographicMobility: z.literal(false),
  specialTaxRegime: z.literal(false).describe('Ordinary resident IRPF with no special regime or reductions.'),
  rateRegularisation: z.literal(false).describe('No recalculation due to changes in salary, employment or personal facts.'),
}).strict()

const workerRates = { commonContingencies: 470n, unemployment: 155n, training: 10n, mei: 15n }
const companyRates = {
  commonContingencies: 2360n, unemployment: 550n, training: 60n, fogasa: 20n,
  mei: 75n, occupationalTemporaryDisability: 80n, occupationalPermanentDisabilityAndDeath: 70n,
}

function contributions(base: bigint, rates: Record<string, bigint>) {
  const amounts: Record<string, bigint> = {}
  for (const [name, rate] of Object.entries(rates)) {
    const amount = exactRate(base, rate)
    if (amount === undefined) return undefined
    amounts[name] = amount
  }
  return amounts
}

export function spainPayroll(input: z.infer<typeof SpainPayrollInput>) {
  const gross = cents(input.gross)
  // Above the low-pay withholding limits and all group floors, through the General Regime ceiling.
  if (gross < 300000n || gross > 510120n) return unsupported('The verified monthly gross range is EUR 3,000 to 5,101.20.')
  const employee = contributions(gross, workerRates)
  const employer = contributions(gross, companyRates)
  if (!employee || !employer) return unsupported('An insurance component requires sub-cent settlement rounding.')

  const annualGross = gross * 12n
  const annualSocial = Object.values(employee).reduce((a, b) => a + b, 0n) * 12n
  const base = annualGross - annualSocial - 200000n
  // AEAT scale expressed in hundredths of a cent. Both possible bands begin above EUR 20,200.
  const scaledQuota = base <= 3520000n
    ? 422550n * 100n + (base - 2020000n) * 30n
    : 872550n * 100n + (base - 3520000n) * 37n
  const personalMinimumTax = 555000n * 19n
  const rateBps = (scaledQuota - personalMinimumTax) * 100n / annualGross
  const tax = (gross * rateBps + 5000n) / 10000n
  const version = input.payDate < '2026-09-10' ? 'es-madrid-2026-01-v1' : 'es-madrid-2026-09-v1'
  return calculated(version, gross, 'irpfWithholding', tax, employee, employer)
}
