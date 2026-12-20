import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
  CountryTaxLineItem,
} from '@nessie/schemas/finance-country-tax'
import type { CountryJurisdictionSpec, ProgressiveBracket } from './types.js'

export type MoneyRounder = (value: number, decimals?: number) => number

export type VatReturnBoxTotals = {
  outputVat: number
  reverseChargeOutputVat: number
  deductibleInputVat: number
  netVatPayable: number
  totalTaxableSalesNet: number
  totalPurchasesNet: number
  intraEuSalesNet: number
  exportsNet: number
}

export function roundHalfUpMoney(value: number, decimals = 2): number {
  const factor = 10 ** decimals
  return Math.round((value + Number.EPSILON) * factor) / factor
}

export function computeProgressiveBrackets(
  taxableBase: number,
  brackets: readonly ProgressiveBracket[],
  round: (n: number) => number,
): { total: number; slices: CountryTaxLineItem[] } {
  const base = Math.max(0, taxableBase)
  let total = 0
  const slices: CountryTaxLineItem[] = []
  for (let i = 0; i < brackets.length; i++) {
    const b = brackets[i]!
    if (base <= b.from) break
    const upper = b.upTo === null ? base : Math.min(base, b.upTo)
    const sliceBase = Math.max(0, upper - b.from)
    if (sliceBase <= 0) continue
    const amount = round((sliceBase * b.ratePercent) / 100)
    total = round(total + amount)
    slices.push({
      code: `pit_band_${i + 1}`,
      label: b.label ?? `PIT bracket ${i + 1} (${b.ratePercent}%)`,
      base: round(sliceBase),
      ratePercent: b.ratePercent,
      amount,
    })
  }
  return { total, slices }
}

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export function defaultVatReturnBoxes(totals: VatReturnBoxTotals): Record<string, number> {
  return {
    output_vat: totals.outputVat,
    reverse_charge_vat: totals.reverseChargeOutputVat,
    input_vat_deductible: totals.deductibleInputVat,
    net_vat_payable: totals.netVatPayable,
    sales_net: totals.totalTaxableSalesNet,
    purchases_net: totals.totalPurchasesNet,
    intra_eu_supplies: totals.intraEuSalesNet,
    exports_non_eu: totals.exportsNet,
  }
}

export function calculateVatTotals(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  round: MoneyRounder,
  buildBoxes: (totals: VatReturnBoxTotals) => Record<string, number>,
): CountryTaxCalculationResult['vat'] {
  let outputVat = 0
  let reverseChargeOutputVat = 0
  let deductibleInputVat = 0
  let totalTaxableSalesNet = 0
  let totalPurchasesNet = 0
  let intraEuSalesNet = 0
  let exportsNet = 0

  for (const inv of request.invoices) {
    totalTaxableSalesNet = round(totalTaxableSalesNet + inv.netAmount)
    if (inv.vatTreatment === 'intra_eu_b2b') {
      intraEuSalesNet = round(intraEuSalesNet + inv.netAmount)
    } else if (inv.vatTreatment === 'export_non_eu') {
      exportsNet = round(exportsNet + inv.netAmount)
    } else if (request.vatRegistered && inv.vatTreatment !== 'exempt' && inv.vatTreatment !== 'reverse_charge') {
      outputVat = round(outputVat + (inv.netAmount * inv.vatRatePercent) / 100)
    }
  }

  for (const rcpt of request.receipts) {
    totalPurchasesNet = round(totalPurchasesNet + rcpt.netAmount)
    if (!request.vatRegistered) continue
    const rawVat = round((rcpt.netAmount * rcpt.vatRatePercent) / 100)
    const deductible = round((rawVat * rcpt.vatDeductiblePercent) / 100)
    if (rcpt.reverseCharge) {
      reverseChargeOutputVat = round(reverseChargeOutputVat + rawVat)
      deductibleInputVat = round(deductibleInputVat + deductible)
    } else {
      deductibleInputVat = round(deductibleInputVat + deductible)
    }
  }

  const totalOutput = round(outputVat + reverseChargeOutputVat)
  const netVatPayable = round(totalOutput - deductibleInputVat)
  const boxes = buildBoxes({
    outputVat,
    reverseChargeOutputVat,
    deductibleInputVat,
    netVatPayable,
    totalTaxableSalesNet,
    totalPurchasesNet,
    intraEuSalesNet,
    exportsNet,
  })

  return {
    standardRatePercent: spec.vat.standardRate,
    outputVat,
    reverseChargeOutputVat,
    deductibleInputVat,
    netVatPayable,
    totalTaxableSalesNet,
    totalPurchasesNet,
    boxes,
  }
}

export function calculateCorporateTaxResult(
  request: CountryTaxCalculationRequest,
  employerPayrollCost: number,
  spec: CountryJurisdictionSpec,
  round: MoneyRounder,
): CountryTaxCalculationResult['corporateTax'] {
  const { countryCode, cit } = spec
  const totalSalesNet = request.invoices.reduce((sum, inv) => round(sum + inv.netAmount), 0)
  const totalExpensesNet = request.receipts.reduce((sum, r) => round(sum + r.netAmount), 0)
  const nonDeductible = request.receipts
    .filter(r => r.category === 'entertainment_non_deductible')
    .reduce((sum, r) => round(sum + r.netAmount), 0)

  const accountingProfitBeforeTax = round(totalSalesNet - totalExpensesNet - employerPayrollCost)
  const lossRelief = Math.min(Math.max(0, accountingProfitBeforeTax + nonDeductible), request.priorLossesBroughtForward)
  const taxableProfit = round(Math.max(0, accountingProfitBeforeTax + nonDeductible - lossRelief))

  const breakdown: CountryTaxLineItem[] = []
  let nationalCit = 0
  let surchargesAndLocalTradeTax = 0

  if (request.entityKind === 'company') {
    if (cit.distributionModel === 'distributed_profit') {
      const distributedGross = request.dividendDistribution?.grossAmount ?? 0
      const appliedRate = cit.standardRate
      nationalCit = round((distributedGross * appliedRate) / 100)
      breakdown.push({
        code: 'cit_distributed_profit',
        label: `${countryCode} Distributed-profit CIT (${appliedRate}% of gross distribution; 0% retained)`,
        base: distributedGross,
        ratePercent: appliedRate,
        amount: nationalCit,
      })
    } else if (cit.distributionModel === 'full_imputation') {
      const grossCit = round((taxableProfit * cit.standardRate) / 100)
      const refund = cit.imputationRefundFraction
        ? round(grossCit * cit.imputationRefundFraction)
        : 0
      nationalCit = round(grossCit - refund)
      breakdown.push({
        code: 'cit_imputation_gross',
        label: `${countryCode} Headline CIT (${cit.standardRate}%)`,
        base: taxableProfit,
        ratePercent: cit.standardRate,
        amount: grossCit,
      })
      if (refund > 0) {
        breakdown.push({
          code: 'cit_imputation_refund',
          label: `${countryCode} Shareholder imputation refund`,
          base: grossCit,
          ratePercent: round(cit.imputationRefundFraction! * 100),
          amount: -refund,
        })
      }
    } else {
      const turnover = request.annualTurnoverOverride ?? totalSalesNet
      const usesFlatSmeRevenueRate =
        request.isSme && cit.smeRate !== undefined && cit.smeRevenueThreshold !== undefined
        && cit.smeProfitThreshold === undefined && turnover <= cit.smeRevenueThreshold

      if (usesFlatSmeRevenueRate) {
        nationalCit = round((taxableProfit * cit.smeRate!) / 100)
        breakdown.push({
          code: 'cit_sme_revenue',
          label: `${countryCode} SME CIT (${cit.smeRate}%)`,
          base: taxableProfit,
          ratePercent: cit.smeRate!,
          amount: nationalCit,
        })
      } else if (request.isSme && cit.smeRate !== undefined && cit.smeProfitThreshold !== undefined) {
        const lowSlice = Math.min(taxableProfit, cit.smeProfitThreshold)
        const highSlice = Math.max(0, taxableProfit - cit.smeProfitThreshold)
        const lowTax = round((lowSlice * cit.smeRate) / 100)
        const highTax = round((highSlice * cit.standardRate) / 100)
        nationalCit = round(lowTax + highTax)
        breakdown.push({
          code: 'cit_sme_band',
          label: `${countryCode} SME CIT band (${cit.smeRate}%)`,
          base: lowSlice,
          ratePercent: cit.smeRate,
          amount: lowTax,
        })
        if (highSlice > 0) {
          breakdown.push({
            code: 'cit_standard_band',
            label: `${countryCode} Standard CIT band (${cit.standardRate}%)`,
            base: highSlice,
            ratePercent: cit.standardRate,
            amount: highTax,
          })
        }
      } else {
        nationalCit = round((taxableProfit * cit.standardRate) / 100)
        breakdown.push({
          code: 'cit_standard',
          label: `${countryCode} Corporate Income Tax (${cit.standardRate}%)`,
          base: taxableProfit,
          ratePercent: cit.standardRate,
          amount: nationalCit,
        })
      }
    }

    if (cit.surtaxPercentOfCit && nationalCit > 0) {
      const surtax = round((nationalCit * cit.surtaxPercentOfCit) / 100)
      surchargesAndLocalTradeTax = round(surchargesAndLocalTradeTax + surtax)
      breakdown.push({
        code: 'cit_surtax',
        label: `${countryCode} CIT solidarity surcharge (${cit.surtaxPercentOfCit}% of CIT)`,
        base: nationalCit,
        ratePercent: cit.surtaxPercentOfCit,
        amount: surtax,
      })
    }

    if (cit.localTradeTaxRate && taxableProfit > 0) {
      const localRate = request.localMultiplier !== undefined
        ? round((cit.localTradeTaxRate * request.localMultiplier) / 100, 4)
        : cit.localTradeTaxRate
      const localTax = round((taxableProfit * localRate) / 100)
      surchargesAndLocalTradeTax = round(surchargesAndLocalTradeTax + localTax)
      breakdown.push({
        code: 'local_trade_tax',
        label: `${cit.localTradeTaxLabel ?? 'Local business tax'} (${localRate}%)`,
        base: taxableProfit,
        ratePercent: localRate,
        amount: localTax,
      })
    }

    if (cit.minimumTax && nationalCit + surchargesAndLocalTradeTax < cit.minimumTax) {
      const topUp = round(cit.minimumTax - (nationalCit + surchargesAndLocalTradeTax))
      nationalCit = round(nationalCit + topUp)
      breakdown.push({
        code: 'cit_minimum_topup',
        label: `${countryCode} Statutory minimum corporate tax`,
        base: cit.minimumTax,
        ratePercent: null,
        amount: topUp,
      })
    }
  }

  const totalCorporateTax = round(nationalCit + surchargesAndLocalTradeTax)
  const effectiveRatePercent = taxableProfit > 0
    ? round((totalCorporateTax / taxableProfit) * 100, 2)
    : 0
  const netProfitAfterTax = round(accountingProfitBeforeTax - totalCorporateTax)

  return {
    accountingProfitBeforeTax,
    nonDeductibleAdjustments: nonDeductible,
    taxableProfit,
    nationalCit,
    surchargesAndLocalTradeTax,
    totalCorporateTax,
    effectiveRatePercent,
    netProfitAfterTax,
    distributionModel: cit.distributionModel,
    breakdown,
  }
}
