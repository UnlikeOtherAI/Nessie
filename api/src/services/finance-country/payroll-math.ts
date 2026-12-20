import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
  CountryTaxLineItem,
} from '@nessie/schemas/finance-country-tax'
import { computeProgressiveBrackets, getReportingPeriodInfo, type MoneyRounder } from './tax-math.js'
import type { CountryJurisdictionSpec } from './types.js'

export function calculateSocialContribution(
  grossSalary: number,
  ratePercent: number,
  threshold: number | undefined,
  cap: number | undefined,
  fixedAnnual: number | undefined,
  round: MoneyRounder,
): number {
  const capped = cap ? Math.min(grossSalary, cap) : grossSalary
  const base = Math.max(0, capped - (threshold ?? 0))
  return round((base * ratePercent) / 100 + (fixedAnnual ?? 0))
}

export function calculatePersonalIncomeTaxResult(
  grossIncome: number,
  deductibleEmployeeSocial: number,
  options: { isEmployed: boolean; churchTaxOptIn?: boolean; regionCode?: string },
  spec: CountryJurisdictionSpec,
  round: MoneyRounder,
): { total: number; breakdown: CountryTaxLineItem[] } {
  const { countryCode, pit } = spec
  const taxableBase = Math.max(0, round(grossIncome - deductibleEmployeeSocial - pit.personalAllowance))
  const { total: nationalTax, slices } = computeProgressiveBrackets(taxableBase, pit.brackets, n => round(n))
  const breakdown: CountryTaxLineItem[] = [...slices]
  let total = nationalTax

  if (pit.municipalTaxRate && taxableBase > 0) {
    const municipalTax = round((taxableBase * pit.municipalTaxRate) / 100)
    total = round(total + municipalTax)
    breakdown.push({
      code: 'pit_municipal',
      label: `${countryCode} Municipal/regional PIT (${pit.municipalTaxRate}%)`,
      base: taxableBase,
      ratePercent: pit.municipalTaxRate,
      amount: municipalTax,
    })
  }

  if (pit.basicTaxCredit && options.isEmployed) {
    const applied = Math.min(total, pit.basicTaxCredit)
    total = round(total - applied)
    breakdown.push({
      code: 'pit_basic_credit',
      label: `${countryCode} Basic taxpayer credit`,
      base: pit.basicTaxCredit,
      ratePercent: null,
      amount: -applied,
    })
  }

  if (pit.solidarityThreshold !== undefined && pit.solidarityRatePercent && taxableBase > pit.solidarityThreshold) {
    const excess = round(taxableBase - pit.solidarityThreshold)
    const surtax = round((excess * pit.solidarityRatePercent) / 100)
    total = round(total + surtax)
    breakdown.push({
      code: 'pit_solidarity',
      label: pit.solidaritySurchargeLabel ?? `${countryCode} Solidarity surcharge`,
      base: excess,
      ratePercent: pit.solidarityRatePercent,
      amount: surtax,
    })
  }

  return { total: Math.max(0, total), breakdown }
}

export function calculatePayrollResult(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  round: MoneyRounder,
  hooks: {
    computeEmployeeSocial: (grossSalary: number) => number
    computeEmployerSocial: (grossSalary: number) => number
    isEmployeeSocialDeductibleForPit: () => boolean
    computePersonalIncomeTax: (
      grossIncome: number,
      deductibleEmployeeSocial: number,
      options: { isEmployed: boolean; churchTaxOptIn?: boolean; regionCode?: string },
    ) => { total: number; breakdown: CountryTaxLineItem[] }
  },
): CountryTaxCalculationResult['payroll'] {
  const { periodFactor } = getReportingPeriodInfo(request)
  const employees: CountryTaxCalculationResult['payroll']['employees'] = []
  let totalGrossPayroll = 0
  let totalEmployeeIncomeTax = 0
  let totalEmployeeSocialContributions = 0
  let totalEmployeeNetPay = 0
  let totalEmployerSocialContributions = 0

  for (const emp of request.employees) {
    const periodGross = periodFactor === 1
      ? emp.annualGrossSalary
      : round(emp.annualGrossSalary * periodFactor)
    const annualEmployeeSocial = hooks.computeEmployeeSocial(emp.annualGrossSalary)
    const annualEmployerSocial = hooks.computeEmployerSocial(emp.annualGrossSalary)
    const deductibleForPit = hooks.isEmployeeSocialDeductibleForPit() ? annualEmployeeSocial : 0
    const annualPitResult = hooks.computePersonalIncomeTax(emp.annualGrossSalary, deductibleForPit, {
      isEmployed: true,
      churchTaxOptIn: emp.churchTaxOptIn,
      regionCode: emp.regionCode ?? request.regionCode,
    })
    const employeeSocial = periodFactor === 1
      ? annualEmployeeSocial
      : round(annualEmployeeSocial * periodFactor)
    const employerSocial = periodFactor === 1
      ? annualEmployerSocial
      : round(annualEmployerSocial * periodFactor)
    const incomeTax = periodFactor === 1
      ? annualPitResult.total
      : round(annualPitResult.total * periodFactor)
    const pitBreakdown = periodFactor === 1
      ? annualPitResult.breakdown
      : annualPitResult.breakdown.map(item => ({
          ...item,
          base: round(item.base * periodFactor),
          amount: round(item.amount * periodFactor),
        }))
    const netPay = round(periodGross - incomeTax - employeeSocial)
    const totalEmployerCost = round(periodGross + employerSocial)

    const breakdown: CountryTaxLineItem[] = [
      ...pitBreakdown,
      {
        code: 'employee_social',
        label: spec.social.contributionLabels.employee,
        base: periodGross,
        ratePercent: spec.social.employeeRatePercent,
        amount: employeeSocial,
      },
      {
        code: 'employer_social',
        label: spec.social.contributionLabels.employer,
        base: periodGross,
        ratePercent: spec.social.employerRatePercent,
        amount: employerSocial,
      },
    ]

    employees.push({
      id: emp.id,
      name: emp.name,
      grossSalary: periodGross,
      incomeTax,
      employeeSocial,
      netPay,
      employerSocial,
      totalEmployerCost,
      breakdown,
    })

    totalGrossPayroll = round(totalGrossPayroll + periodGross)
    totalEmployeeIncomeTax = round(totalEmployeeIncomeTax + incomeTax)
    totalEmployeeSocialContributions = round(totalEmployeeSocialContributions + employeeSocial)
    totalEmployeeNetPay = round(totalEmployeeNetPay + netPay)
    totalEmployerSocialContributions = round(totalEmployerSocialContributions + employerSocial)
  }

  return {
    totalGrossPayroll,
    totalEmployeeIncomeTax,
    totalEmployeeSocialContributions,
    totalEmployeeNetPay,
    totalEmployerSocialContributions,
    totalEmployerCost: round(totalGrossPayroll + totalEmployerSocialContributions),
    employees,
  }
}

export function calculatePersonalAndDistributionResult(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  round: MoneyRounder,
  hooks: {
    supportsNonDomZeroDividendTax: () => boolean
    isEmployeeSocialDeductibleForPit: () => boolean
    computePersonalIncomeTax: (
      grossIncome: number,
      deductibleEmployeeSocial: number,
      options: { isEmployed: boolean; churchTaxOptIn?: boolean; regionCode?: string },
    ) => { total: number; breakdown: CountryTaxLineItem[] }
  },
): CountryTaxCalculationResult['personalAndDistribution'] {
  const breakdown: CountryTaxLineItem[] = []
  const { countryCode, pit, social } = spec

  let dividendGross = 0
  let dividendTaxWithheld = 0
  let distributedCorporateTax = 0
  if (request.dividendDistribution && request.dividendDistribution.grossAmount > 0) {
    dividendGross = request.dividendDistribution.grossAmount
    if (request.entityKind === 'company' && spec.cit.distributionModel === 'distributed_profit') {
      distributedCorporateTax = round((dividendGross * spec.cit.standardRate) / 100)
      breakdown.push({
        code: 'cit_distributed_profit_deduction',
        label: `${countryCode} Distributed-profit CIT allocated from gross (${spec.cit.standardRate}%)`,
        base: dividendGross,
        ratePercent: spec.cit.standardRate,
        amount: distributedCorporateTax,
      })
    }
    if (request.dividendDistribution.recipientKind === 'eu_parent_company') {
      dividendTaxWithheld = 0
    } else if (request.dividendDistribution.nonDom && hooks.supportsNonDomZeroDividendTax()) {
      dividendTaxWithheld = 0
    } else {
      const taxableDividend = Math.max(0, dividendGross - (pit.dividendAllowance ?? 0))
      dividendTaxWithheld = round((taxableDividend * pit.dividendTaxRate) / 100)
    }
    if (distributedCorporateTax === 0 || dividendTaxWithheld > 0) {
      breakdown.push({
        code: 'dividend_tax',
        label: `${countryCode} Dividend withholding tax (${pit.dividendTaxRate}%)`,
        base: dividendGross,
        ratePercent: dividendGross > 0 ? round((dividendTaxWithheld / dividendGross) * 100, 2) : 0,
        amount: dividendTaxWithheld,
      })
    }
  }
  const dividendNetCash = round(dividendGross - distributedCorporateTax - dividendTaxWithheld)

  let capitalGainAmount = 0
  let capitalGainTax = 0
  if (request.personalCapitalGain && request.personalCapitalGain.amount > 0) {
    capitalGainAmount = request.personalCapitalGain.amount
    const isCrypto = request.personalCapitalGain.assetClass === 'crypto'
    const holding = request.personalCapitalGain.holdingPeriodMonths ?? request.personalCapitalGain.holdingMonths
    const exemptByHolding = isCrypto
      && pit.cryptoExemptAfterMonths !== undefined
      && holding >= pit.cryptoExemptAfterMonths
    const rate = exemptByHolding ? 0 : (isCrypto ? pit.cryptoTaxRate : pit.capitalGainsRate)
    const taxableGain = Math.max(0, capitalGainAmount - (pit.capitalGainsAllowance ?? 0))
    capitalGainTax = round((taxableGain * rate) / 100)
    breakdown.push({
      code: isCrypto ? 'crypto_cgt' : 'capital_gains_tax',
      label: `${countryCode} ${isCrypto ? 'Crypto-asset' : 'Capital gains'} tax (${rate}%)`,
      base: taxableGain,
      ratePercent: rate,
      amount: capitalGainTax,
    })
  }

  let soleTraderProfit = 0
  let soleTraderIncomeTax = 0
  let soleTraderSocialContributions = 0
  if (request.soleTraderAnnualProfit !== undefined && request.soleTraderAnnualProfit > 0) {
    soleTraderProfit = request.soleTraderAnnualProfit
    const flatExpense = pit.soleTraderFlatExpensePercent
      ? round((soleTraderProfit * pit.soleTraderFlatExpensePercent) / 100)
      : 0
    const taxableProfit = Math.max(0, round(soleTraderProfit - flatExpense))
    const socialBase = round(taxableProfit * (social.selfEmployedBaseFactor ?? 1))
    soleTraderSocialContributions = Math.max(
      social.selfEmployedMinAnnual ?? 0,
      round((socialBase * social.selfEmployedRatePercent) / 100),
    )
    const pitRes = hooks.computePersonalIncomeTax(
      taxableProfit,
      hooks.isEmployeeSocialDeductibleForPit() ? soleTraderSocialContributions : 0,
      { isEmployed: false, regionCode: request.regionCode },
    )
    soleTraderIncomeTax = pitRes.total
    breakdown.push({
      code: 'sole_trader_pit',
      label: `${countryCode} Self-employed PIT`,
      base: taxableProfit,
      ratePercent: taxableProfit > 0 ? round((soleTraderIncomeTax / taxableProfit) * 100, 2) : 0,
      amount: soleTraderIncomeTax,
    })
    breakdown.push({
      code: 'sole_trader_social',
      label: `${countryCode} Self-employed social contributions`,
      base: socialBase,
      ratePercent: social.selfEmployedRatePercent,
      amount: soleTraderSocialContributions,
    })
  }

  return {
    dividendGross,
    dividendTaxWithheld,
    dividendNetCash,
    capitalGainAmount,
    capitalGainTax,
    soleTraderProfit,
    soleTraderIncomeTax,
    soleTraderSocialContributions,
    soleTraderNetTakeHome: round(soleTraderProfit - soleTraderIncomeTax - soleTraderSocialContributions),
    breakdown,
  }
}
