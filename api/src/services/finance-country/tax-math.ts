import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
  CountryTaxLineItem,
} from '@nessie/schemas/finance-country-tax'
import {
  assertValidInvoiceVatTreatment,
  computeInvoiceOutputVat,
  normalizeTransactionsToFunctional,
  roundAddMoney,
  roundHalfUpMoney,
  roundPercentMoney,
  roundSubMoney,
  type MoneyRounder,
} from './period-and-fx.js'
import type { CountryJurisdictionSpec, ProgressiveBracket } from './types.js'

export {
  assertSupportedTaxPeriod,
  assertValidInvoiceVatTreatment,
  computeInvoiceOutputVat,
  convertDocumentToFunctional,
  getReportingPeriodInfo,
  isLeapYear,
  isValidIsoDate,
  normalizeTransactionsToFunctional,
  parseIsoDateUtcMs,
  roundHalfUpMoney,
  type FunctionalConversionResult,
  type MoneyRounder,
} from './period-and-fx.js'

export type VatReturnBoxTotals = {
  outputVat: number
  reverseChargeOutputVat: number
  deductibleInputVat: number
  netVatPayable: number
  totalTaxableSalesNet: number
  totalPurchasesNet: number
  reverseChargePurchasesNet: number
  intraEuSalesNet: number
  exportsNet: number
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
    const sliceBase = Math.max(0, roundSubMoney(upper, b.from, round === roundHalfUpMoney ? roundHalfUpMoney : round))
    if (sliceBase <= 0) continue
    const amount = roundPercentMoney(sliceBase, b.ratePercent, round)
    total = roundAddMoney(total, amount, round)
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
    reverse_charge_purchases_net: totals.reverseChargePurchasesNet,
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
  const { invoices, receipts } = normalizeTransactionsToFunctional(request, spec, round)
  let outputVat = 0
  let reverseChargeOutputVat = 0
  let deductibleInputVat = 0
  let totalTaxableSalesNet = 0
  let totalPurchasesNet = 0
  let reverseChargePurchasesNet = 0
  let intraEuSalesNet = 0
  let exportsNet = 0

  for (const inv of invoices) {
    assertValidInvoiceVatTreatment(inv)
    totalTaxableSalesNet = roundAddMoney(totalTaxableSalesNet, inv.netAmount, round)
    if (inv.vatTreatment === 'intra_eu_b2b') {
      intraEuSalesNet = roundAddMoney(intraEuSalesNet, inv.netAmount, round)
    } else if (inv.vatTreatment === 'export_non_eu') {
      exportsNet = roundAddMoney(exportsNet, inv.netAmount, round)
    } else {
      outputVat = roundAddMoney(outputVat, computeInvoiceOutputVat(inv, request.vatRegistered, round), round)
    }
  }

  for (const rcpt of receipts) {
    totalPurchasesNet = roundAddMoney(totalPurchasesNet, rcpt.netAmount, round)
    if (!request.vatRegistered) continue
    const effectiveDeductiblePercent = rcpt.category === 'entertainment_non_deductible'
      ? 0
      : rcpt.vatDeductiblePercent
    const rawVat = roundPercentMoney(rcpt.netAmount, rcpt.vatRatePercent, round)
    const deductible = roundPercentMoney(rawVat, effectiveDeductiblePercent, round)
    if (rcpt.reverseCharge) {
      reverseChargePurchasesNet = roundAddMoney(reverseChargePurchasesNet, rcpt.netAmount, round)
      reverseChargeOutputVat = roundAddMoney(reverseChargeOutputVat, rawVat, round)
      deductibleInputVat = roundAddMoney(deductibleInputVat, deductible, round)
    } else {
      deductibleInputVat = roundAddMoney(deductibleInputVat, deductible, round)
    }
  }

  const totalOutput = roundAddMoney(outputVat, reverseChargeOutputVat, round)
  const netVatPayable = roundSubMoney(totalOutput, deductibleInputVat, round)
  const boxes = buildBoxes({
    outputVat,
    reverseChargeOutputVat,
    deductibleInputVat,
    netVatPayable,
    totalTaxableSalesNet,
    totalPurchasesNet,
    reverseChargePurchasesNet,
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
  standardRateOverride?: number,
): CountryTaxCalculationResult['corporateTax'] {
  const { invoices, receipts } = normalizeTransactionsToFunctional(request, spec, round)
  const { countryCode, cit } = spec
  const effectiveStandardRate = standardRateOverride ?? cit.standardRate
  const totalSalesNet = invoices.reduce((sum, inv) => round(sum + inv.netAmount), 0)
  const totalExpensesNet = receipts.reduce((sum, r) => round(sum + r.netAmount), 0)
  const nonDeductible = receipts
    .filter(r => r.category === 'entertainment_non_deductible')
    .reduce((sum, r) => round(sum + r.netAmount), 0)

  const accountingProfitBeforeTax = round(totalSalesNet - totalExpensesNet - employerPayrollCost)
  const lossRelief = Math.min(Math.max(0, accountingProfitBeforeTax + nonDeductible), request.priorLossesBroughtForward)
  const taxableProfit = round(Math.max(0, accountingProfitBeforeTax + nonDeductible - lossRelief))

  const breakdown: CountryTaxLineItem[] = []
  let nationalCit = 0
  let surchargesAndLocalTradeTax = 0
  let shareholderRefundEstimate: number | undefined

  if (request.entityKind === 'company') {
    if (cit.distributionModel === 'distributed_profit') {
      const distributedGross = request.dividendDistribution?.grossAmount ?? 0
      nationalCit = round((distributedGross * effectiveStandardRate) / 100)
      breakdown.push({
        code: 'cit_distributed_profit',
        label: `${countryCode} Distributed-profit CIT (${effectiveStandardRate}% of gross distribution; 0% retained)`,
        base: distributedGross,
        ratePercent: effectiveStandardRate,
        amount: nationalCit,
      })
    } else if (cit.distributionModel === 'full_imputation') {
      const grossCit = round((taxableProfit * effectiveStandardRate) / 100)
      nationalCit = grossCit
      breakdown.push({
        code: 'cit_imputation_gross',
        label: `${countryCode} Company CIT (${effectiveStandardRate}% — before shareholder refund)`,
        base: taxableProfit,
        ratePercent: effectiveStandardRate,
        amount: grossCit,
      })
      const distributedGross = request.dividendDistribution?.grossAmount ?? 0
      if (nationalCit > 0 && distributedGross > 0 && cit.imputationRefundFraction) {
        const distributedTaxBase = Math.min(
          nationalCit,
          round((distributedGross * effectiveStandardRate) / 100),
        )
        shareholderRefundEstimate = round(distributedTaxBase * cit.imputationRefundFraction)
      } else {
        shareholderRefundEstimate = 0
      }
    } else {
      const turnover = request.annualTurnoverOverride ?? totalSalesNet
      const withinRevenueCeiling = cit.smeRevenueThreshold === undefined || turnover <= cit.smeRevenueThreshold
      const usesFlatSmeRevenueRate =
        request.isSme && cit.smeRate !== undefined && cit.smeRevenueThreshold !== undefined
        && cit.smeProfitThreshold === undefined && withinRevenueCeiling

      if (usesFlatSmeRevenueRate) {
        nationalCit = round((taxableProfit * cit.smeRate!) / 100)
        breakdown.push({
          code: 'cit_sme_revenue',
          label: `${countryCode} SME CIT (${cit.smeRate}%)`,
          base: taxableProfit,
          ratePercent: cit.smeRate!,
          amount: nationalCit,
        })
      } else if (request.isSme && cit.smeRate !== undefined && cit.smeProfitThreshold !== undefined
        && withinRevenueCeiling) {
        const lowSlice = Math.min(taxableProfit, cit.smeProfitThreshold)
        const highSlice = Math.max(0, taxableProfit - cit.smeProfitThreshold)
        const lowTax = round((lowSlice * cit.smeRate) / 100)
        const highTax = round((highSlice * effectiveStandardRate) / 100)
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
            label: `${countryCode} Standard CIT band (${effectiveStandardRate}%)`,
            base: highSlice,
            ratePercent: effectiveStandardRate,
            amount: highTax,
          })
        }
      } else {
        nationalCit = round((taxableProfit * effectiveStandardRate) / 100)
        breakdown.push({
          code: 'cit_standard',
          label: `${countryCode} Corporate Income Tax (${effectiveStandardRate}%)`,
          base: taxableProfit,
          ratePercent: effectiveStandardRate,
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
      const multiplier = request.localMultiplier ?? cit.localTradeTaxDefaultMultiplier
      const localRate = multiplier !== undefined
        ? round((cit.localTradeTaxRate * multiplier) / 100, 4)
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
    ...(shareholderRefundEstimate !== undefined ? { shareholderRefundEstimate } : {}),
    breakdown,
  }
}
