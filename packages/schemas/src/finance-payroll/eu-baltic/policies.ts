import { max, min, rate, result, unsupported } from './amounts.js'
import type { EePay, LtPay, LvPay, PlPay } from './input.js'

export function estonia(input: EePay) {
  const { gross, basicExemption, pensionPercent } = input
  const employeeUnemployment = rate(gross, 160n)
  const fundedPension = rate(gross, BigInt(pensionPercent) * 100n)
  const incomeTax = rate(max(0n, gross - employeeUnemployment - fundedPension - basicExemption), 2200n)
  return result('EE', gross, incomeTax, { employeeUnemployment, fundedPension }, {
    socialTax: rate(max(gross, 88_600n), 3300n), employerUnemployment: rate(gross, 80n),
  })
}

export function latvia(input: LvPay) {
  const { gross, priorSocialBase, dependants, taxBookFiled } = input
  if (gross < 78_000n) return unsupported('Below the monthly minimum. Quarterly minimum contributions need review.')
  if (priorSocialBase + gross > 10_530_000n) return unsupported('Annual social contribution ceiling exceeded.')
  if (!taxBookFiled && dependants !== 0) return unsupported('Dependent relief requires a filed tax book.')
  const employeeVsaoi = rate(gross, 1050n)
  const relief = taxBookFiled ? 55_000n + BigInt(dependants) * 25_000n : 0n
  const incomeTax = rate(max(0n, gross - employeeVsaoi - relief), 2550n)
  return result('LV', gross, incomeTax, { employeeVsaoi }, {
    employerVsaoi: rate(gross, 2359n), businessRiskDuty: 36n,
  })
}

export function lithuania(input: LtPay) {
  const { gross, applyNpd, priorGross, pensionParticipant, contract, accidentGroup } = input
  if (gross < 115_300n) return unsupported('Below the monthly minimum. Social contribution floor requires review.')
  if (priorGross + gross > 8_323_740n) return unsupported('Year-to-date pay exceeds the verified 36 VDU band.')
  // Round the resulting allowance once, including at half-cent taper boundaries.
  const npdNumerator = 74_700n * 100n - 49n * (gross - 115_300n)
  const npd = applyNpd ? (max(0n, npdNumerator) + 50n) / 100n : 0n
  const incomeTax = rate(gross - npd, 2000n)
  const accident = { 1: 14n, 2: 49n, 3: 70n, 4: 140n }[accidentGroup]
  const unemployment = contract === 'permanent' ? 131n : 203n
  // Sodra's combined employer tariff includes the Guarantee and Long-term Employment funds (16 bp each).
  const employer = rate(gross, unemployment + accident + 16n + 16n)
  const employee = rate(gross, pensionParticipant ? 2250n : 1950n)
  return result('LT', gross, incomeTax, { employeeSodra: employee }, { employerSodra: employer })
}

const wholeZloty = (grosz: bigint) => ((grosz + 50n) / 100n) * 100n

export function poland(input: PlPay) {
  const { gross, priorPensionBase, priorTaxableIncome, expenseAllowance, pit2Reduction, accidentPercent } = input
  if (gross < 480_600n) return unsupported('Below the full-time monthly minimum. Reduced health and fund rules need review.')
  const pensionBase = min(gross, 28_260_000n - priorPensionBase)
  const employeePension = rate(pensionBase, 976n)
  const employeeDisability = rate(pensionBase, 150n)
  const sickness = rate(gross, 245n)
  const healthBase = gross - employeePension - employeeDisability - sickness
  const health = rate(healthBase, 900n)
  const taxable = healthBase - BigInt(expenseAllowance) * 100n
  const lower = min(taxable, max(0n, 12_000_000n - priorTaxableIncome))
  const upper = taxable - lower
  // Without whole-zloty headroom the two band amounts may round differently.
  if (upper > 0n && lower > 0n && lower % 100n !== 0n) {
    return unsupported('Fractional prior income in the PIT threshold-crossing month needs review.')
  }
  const tax = rate(wholeZloty(lower), 1200n) + rate(wholeZloty(upper), 3200n)
  const incomeTax = wholeZloty(max(0n, tax - BigInt(pit2Reduction) * 100n))
  return result('PL', gross, incomeTax, { employeePension, employeeDisability, sickness, health }, {
    employerPension: rate(pensionBase, 976n), employerDisability: rate(pensionBase, 650n),
    accident: rate(gross, accidentPercent), labourAndSolidarityFunds: rate(gross, 245n),
    guaranteedEmployeeBenefitsFund: rate(gross, 10n),
  })
}
