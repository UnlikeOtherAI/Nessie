import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
  CountryTaxInvoiceInput,
  CountryTaxLineItem,
  CountryTaxReceiptInput,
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
  reverseChargePurchasesNet: number
  intraEuSalesNet: number
  exportsNet: number
}

const ZERO_VAT_TREATMENTS = new Set<CountryTaxInvoiceInput['vatTreatment']>([
  'zero_rated',
  'exempt',
  'export_non_eu',
  'intra_eu_b2b',
])

export function roundHalfUpMoney(value: number, decimals = 2): number {
  const factor = 10 ** decimals
  return Math.round((value + Number.EPSILON) * factor) / factor
}

export function assertSupportedTaxPeriod(request: CountryTaxCalculationRequest): {
  periodStart: string
  periodEnd: string
} {
  if (!Number.isInteger(request.taxYear) || request.taxYear < 2025 || request.taxYear > 2027) {
    throw new Error(`unsupported_tax_year: ${request.taxYear} (supported range: 2025..2027)`)
  }
  const periodStart = request.periodStart ?? `${request.taxYear}-01-01`
  const periodEnd = request.periodEnd ?? `${request.taxYear}-12-31`
  if (periodStart > periodEnd) {
    throw new Error(`invalid_reporting_period: periodStart ${periodStart} is after periodEnd ${periodEnd}`)
  }
  return { periodStart, periodEnd }
}

function convertToFunctionalAmount(
  docKind: 'invoice' | 'receipt',
  doc: { number: string; date: string; netAmount: number; currency?: string; fxRateToFunctional?: number },
  functionalCurrency: string,
  periodStart: string,
  periodEnd: string,
  round: MoneyRounder,
): number {
  if (doc.date < periodStart || doc.date > periodEnd) {
    throw new Error(
      `out_of_period_transaction: ${docKind} ${doc.number} date ${doc.date}`
      + ` is outside [${periodStart}, ${periodEnd}]`,
    )
  }
  const docCurrency = (doc.currency ?? functionalCurrency).toUpperCase()
  const targetCurrency = functionalCurrency.toUpperCase()
  if (docCurrency !== targetCurrency) {
    if (
      doc.fxRateToFunctional === undefined
      || !Number.isFinite(doc.fxRateToFunctional)
      || doc.fxRateToFunctional <= 0
    ) {
      throw new Error(
        `missing_fx_rate: ${docKind} ${doc.number} currency ${docCurrency}`
        + ` requires positive fxRateToFunctional to convert to ${targetCurrency}`,
      )
    }
    return round(doc.netAmount * doc.fxRateToFunctional)
  }
  return doc.netAmount
}

export function normalizeTransactionsToFunctional(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  round: MoneyRounder,
): {
  periodStart: string
  periodEnd: string
  invoices: CountryTaxInvoiceInput[]
  receipts: CountryTaxReceiptInput[]
} {
  const { periodStart, periodEnd } = assertSupportedTaxPeriod(request)
  const invoices = request.invoices.map(inv => ({
    ...inv,
    netAmount: convertToFunctionalAmount('invoice', inv, spec.currency, periodStart, periodEnd, round),
  }))
  const receipts = request.receipts.map(rcpt => ({
    ...rcpt,
    netAmount: convertToFunctionalAmount('receipt', rcpt, spec.currency, periodStart, periodEnd, round),
  }))
  return { periodStart, periodEnd, invoices, receipts }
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
    if (ZERO_VAT_TREATMENTS.has(inv.vatTreatment) && inv.vatRatePercent > 0) {
      throw new Error(
        `invalid_vat_rate: invoice ${inv.number} with treatment ${inv.vatTreatment}`
        + ` must have vatRatePercent = 0 (received ${inv.vatRatePercent})`,
      )
    }
    totalTaxableSalesNet = round(totalTaxableSalesNet + inv.netAmount)
    if (inv.vatTreatment === 'intra_eu_b2b') {
      intraEuSalesNet = round(intraEuSalesNet + inv.netAmount)
    } else if (inv.vatTreatment === 'export_non_eu') {
      exportsNet = round(exportsNet + inv.netAmount)
    } else if (request.vatRegistered && !ZERO_VAT_TREATMENTS.has(inv.vatTreatment)
      && inv.vatTreatment !== 'reverse_charge') {
      outputVat = round(outputVat + (inv.netAmount * inv.vatRatePercent) / 100)
    }
  }

  for (const rcpt of receipts) {
    totalPurchasesNet = round(totalPurchasesNet + rcpt.netAmount)
    if (!request.vatRegistered) continue
    const effectiveDeductiblePercent = rcpt.category === 'entertainment_non_deductible'
      ? 0
      : rcpt.vatDeductiblePercent
    const rawVat = round((rcpt.netAmount * rcpt.vatRatePercent) / 100)
    const deductible = round((rawVat * effectiveDeductiblePercent) / 100)
    if (rcpt.reverseCharge) {
      reverseChargePurchasesNet = round(reverseChargePurchasesNet + rcpt.netAmount)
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
      if (distributedGross > 0 && cit.imputationRefundFraction) {
        const distributedTaxBase = grossCit > 0
          ? Math.min(grossCit, round((distributedGross * effectiveStandardRate) / 100))
          : round((distributedGross * effectiveStandardRate) / 100)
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
