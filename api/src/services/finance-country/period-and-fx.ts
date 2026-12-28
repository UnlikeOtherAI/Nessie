import type {
  CountryTaxCalculationRequest,
  CountryTaxInvoiceInput,
  CountryTaxReceiptInput,
} from '@nessie/schemas/finance-country-tax'
import {
  exactAddNumber,
  exactPercentNumber,
  exactProductNumber,
  exactSubNumber,
  roundDecimalHalfUpNumber,
} from '../finance-money/decimal.js'
import type { CountryJurisdictionSpec } from './types.js'

export type MoneyRounder = (value: number, decimals?: number) => number

const DAY_MS = 86_400_000
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const ZERO_VAT_TREATMENTS = new Set<CountryTaxInvoiceInput['vatTreatment']>([
  'zero_rated',
  'exempt',
  'export_non_eu',
  'intra_eu_b2b',
])

const NON_TAXED_OUTPUT_VAT_TREATMENTS = new Set<CountryTaxInvoiceInput['vatTreatment']>([
  'zero_rated',
  'exempt',
  'export_non_eu',
  'intra_eu_b2b',
  'reverse_charge',
])

export type FunctionalConversionResult = {
  functionalNet: number
  functionalCurrency: string
  originalNet: number
  originalCurrency: string
  isForeignCurrency: boolean
  fxRate?: number
}

export function roundHalfUpMoney(value: number, decimals = 2): number {
  return roundDecimalHalfUpNumber(value, decimals)
}

/** Exact base * ratePercent / 100 rounded via `round`; avoids float drift for default half-up rounding. */
export function roundPercentMoney(
  base: number,
  ratePercent: number,
  round: MoneyRounder,
  decimals = 2,
): number {
  if (round === roundHalfUpMoney) return exactPercentNumber(base, ratePercent, decimals)
  return round((base * ratePercent) / 100, decimals)
}

/** Exact a * b rounded via `round`; avoids float drift for default half-up rounding. */
export function roundProductMoney(
  a: number,
  b: number,
  round: MoneyRounder,
  decimals = 2,
): number {
  if (round === roundHalfUpMoney) return exactProductNumber(a, b, decimals)
  return round(a * b, decimals)
}

/** Exact a + b rounded via `round`; avoids float drift for default half-up rounding. */
export function roundAddMoney(
  a: number,
  b: number,
  round: MoneyRounder,
  decimals = 2,
): number {
  if (round === roundHalfUpMoney) return exactAddNumber(a, b, decimals)
  return round(a + b, decimals)
}

/** Exact a - b rounded via `round`; avoids float drift for default half-up rounding. */
export function roundSubMoney(
  a: number,
  b: number,
  round: MoneyRounder,
  decimals = 2,
): number {
  if (round === roundHalfUpMoney) return exactSubNumber(a, b, decimals)
  return round(a - b, decimals)
}

export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const utc = new Date(Date.UTC(year, month - 1, day))
  return (
    utc.getUTCFullYear() === year
    && utc.getUTCMonth() === month - 1
    && utc.getUTCDate() === day
  )
}

export function parseIsoDateUtcMs(value: string, label = 'date'): number {
  if (!isValidIsoDate(value)) {
    throw new Error(`invalid_calendar_date: ${label} ${value} is not a valid YYYY-MM-DD calendar date`)
  }
  const [y, m, d] = value.split('-').map(Number)
  return Date.UTC(y!, m! - 1, d!)
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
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
  const startMs = parseIsoDateUtcMs(periodStart, 'periodStart')
  const endMs = parseIsoDateUtcMs(periodEnd, 'periodEnd')
  if (request.personalCapitalGain?.disposalDate !== undefined) {
    parseIsoDateUtcMs(request.personalCapitalGain.disposalDate, 'disposalDate')
  }
  if (periodStart > periodEnd) {
    throw new Error(`invalid_reporting_period: periodStart ${periodStart} is after periodEnd ${periodEnd}`)
  }
  const startYear = Number(periodStart.slice(0, 4))
  const endYear = Number(periodEnd.slice(0, 4))
  const periodDays = Math.floor((endMs - startMs) / DAY_MS) + 1
  const endsInTaxYear = endYear === request.taxYear
    && (startYear === request.taxYear || (startYear === request.taxYear - 1 && periodDays <= 366))
  const startsInTaxYearSplit = startYear === request.taxYear
    && endYear === request.taxYear + 1
    && periodDays <= 366
  if (!endsInTaxYear && !startsInTaxYearSplit) {
    throw new Error(
      `tax_year_period_mismatch: taxYear ${request.taxYear} is inconsistent with`
      + ` reporting period [${periodStart}, ${periodEnd}] (${periodDays} days)`,
    )
  }
  return { periodStart, periodEnd }
}

export function getReportingPeriodInfo(request: CountryTaxCalculationRequest): {
  periodStart: string
  periodEnd: string
  periodDays: number
  yearDays: number
  periodFactor: number
} {
  const { periodStart, periodEnd } = assertSupportedTaxPeriod(request)
  const startMs = parseIsoDateUtcMs(periodStart, 'periodStart')
  const endMs = parseIsoDateUtcMs(periodEnd, 'periodEnd')
  const periodDays = Math.floor((endMs - startMs) / DAY_MS) + 1
  const yearDays = isLeapYear(request.taxYear) ? 366 : 365
  const isOmitted = !request.periodStart && !request.periodEnd
  const periodFactor = isOmitted || periodDays >= yearDays ? 1 : periodDays / yearDays
  return { periodStart, periodEnd, periodDays, yearDays, periodFactor }
}

export function convertDocumentToFunctional(
  docKind: 'invoice' | 'receipt',
  doc: {
    number: string
    date: string
    netAmount: number
    currency?: string
    fxRateToFunctional?: number
    fxRateDate?: string
  },
  functionalCurrency: string,
  periodStart: string,
  periodEnd: string,
  round: MoneyRounder,
): FunctionalConversionResult {
  const txMs = parseIsoDateUtcMs(doc.date, `${docKind} ${doc.number} date`)
  if (doc.date < periodStart || doc.date > periodEnd) {
    throw new Error(
      `out_of_period_transaction: ${docKind} ${doc.number} date ${doc.date}`
      + ` is outside [${periodStart}, ${periodEnd}]`,
    )
  }
  if (doc.fxRateDate !== undefined) {
    parseIsoDateUtcMs(doc.fxRateDate, `${docKind} ${doc.number} fxRateDate`)
  }
  const originalCurrency = (doc.currency ?? functionalCurrency).toUpperCase()
  const targetCurrency = functionalCurrency.toUpperCase()
  if (originalCurrency !== targetCurrency) {
    if (
      doc.fxRateToFunctional === undefined
      || !Number.isFinite(doc.fxRateToFunctional)
      || doc.fxRateToFunctional <= 0
    ) {
      throw new Error(
        `missing_fx_rate: ${docKind} ${doc.number} currency ${originalCurrency}`
        + ` requires positive fxRateToFunctional to convert to ${targetCurrency}`,
      )
    }
    if (!doc.fxRateDate) {
      throw new Error(
        `missing_fx_rate_date: ${docKind} ${doc.number} currency ${originalCurrency}`
        + ` requires fxRateDate to convert to ${targetCurrency}`,
      )
    }
    const fxMs = parseIsoDateUtcMs(doc.fxRateDate, `${docKind} ${doc.number} fxRateDate`)
    if (fxMs > txMs || txMs - fxMs > 31 * DAY_MS) {
      throw new Error(
        `out_of_range_fx_rate_date: ${docKind} ${doc.number} fxRateDate ${doc.fxRateDate}`
        + ` must fall within 31 days on or before transaction date ${doc.date}`,
      )
    }
    return {
      functionalNet: roundProductMoney(doc.netAmount, doc.fxRateToFunctional, round),
      functionalCurrency: targetCurrency,
      originalNet: doc.netAmount,
      originalCurrency,
      isForeignCurrency: true,
      fxRate: doc.fxRateToFunctional,
    }
  }
  return {
    functionalNet: doc.netAmount,
    functionalCurrency: targetCurrency,
    originalNet: doc.netAmount,
    originalCurrency,
    isForeignCurrency: false,
  }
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
  const invoices = request.invoices.map(inv => {
    const conv = convertDocumentToFunctional('invoice', inv, spec.currency, periodStart, periodEnd, round)
    return { ...inv, netAmount: conv.functionalNet, currency: conv.functionalCurrency }
  })
  const receipts = request.receipts.map(rcpt => {
    const conv = convertDocumentToFunctional('receipt', rcpt, spec.currency, periodStart, periodEnd, round)
    return { ...rcpt, netAmount: conv.functionalNet, currency: conv.functionalCurrency }
  })
  return { periodStart, periodEnd, invoices, receipts }
}

export function assertValidInvoiceVatTreatment(inv: CountryTaxInvoiceInput): void {
  if (ZERO_VAT_TREATMENTS.has(inv.vatTreatment) && inv.vatRatePercent > 0) {
    throw new Error(
      `invalid_vat_rate: invoice ${inv.number} with treatment ${inv.vatTreatment}`
      + ` must have vatRatePercent = 0 (received ${inv.vatRatePercent})`,
    )
  }
  if (inv.vatTreatment === 'domestic_standard' && inv.vatRatePercent <= 0) {
    throw new Error(
      `invalid_vat_rate: invoice ${inv.number} with treatment domestic_standard`
      + ' must have vatRatePercent > 0 (use zero_rated or exempt for 0% supplies)',
    )
  }
}

export function computeInvoiceOutputVat(
  inv: Pick<CountryTaxInvoiceInput, 'netAmount' | 'vatRatePercent' | 'vatTreatment'>,
  vatRegistered: boolean,
  round: MoneyRounder,
): number {
  if (!vatRegistered) return 0
  if (NON_TAXED_OUTPUT_VAT_TREATMENTS.has(inv.vatTreatment)) return 0
  return roundPercentMoney(inv.netAmount, inv.vatRatePercent, round)
}
