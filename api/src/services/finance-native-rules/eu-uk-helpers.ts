import type { FinanceNativeIssueRuleInput } from '@nessie/schemas/finance-native-rules'
import {
  getFinanceInvoicingJurisdiction,
  type FinanceInvoicingJurisdictionSpec,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import type { FinanceCurrency } from '@nessie/schemas/finance-money'
import { createDefaultCountryFinanceRegistry } from '../finance-country/index.js'
import { amountString, decimalUnits, getFinanceCurrencyPrecision, minorAmount, roundHalfUp } from '../finance-money/exact.js'
import { addYears, day } from './common.js'

const countryRegistry = createDefaultCountryFinanceRegistry()

export const normalizeTaxIdentifier = (value: string): string =>
  value.replace(/\s+/g, '').toUpperCase()

export const normalizeDomesticIdentifier = (value: string): string =>
  value.replace(/[\s/-]+/g, '').toUpperCase()

const formatIsoDate = (date: Date): string => date.toISOString().slice(0, 10)

/** Exact calendar-month addition with end-of-month clamping (e.g. DE UStG §14(2), AT UStG §11(1)). */
export function addCalendarMonths(isoDate: string, months: number): string {
  const [yStr, mStr, dStr] = isoDate.split('-')
  const year = Number(yStr)
  const monthIndex = Number(mStr) - 1 + months
  const targetYear = year + Math.floor(monthIndex / 12)
  const targetMonth = ((monthIndex % 12) + 12) % 12
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const clampedDay = Math.min(Number(dStr), lastDay)
  return formatIsoDate(new Date(Date.UTC(targetYear, targetMonth, clampedDay)))
}

/** Add Mon-Fri working days (used for Portugal CIVA Art. 36 five working-day deadline). */
export function addWorkingDays(isoDate: string, workingDays: number): string {
  const cursor = new Date(isoDate + 'T00:00:00.000Z')
  let remaining = workingDays
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    const dow = cursor.getUTCDay()
    if (dow !== 0 && dow !== 6) remaining -= 1
  }
  return formatIsoDate(cursor)
}

export function addCalendarDays(isoDate: string, days: number): string {
  const cursor = new Date(isoDate + 'T00:00:00.000Z')
  cursor.setUTCDate(cursor.getUTCDate() + days)
  return formatIsoDate(cursor)
}

export function followMonthDay(isoDate: string, dayOfMonth: number): string {
  const [yStr, mStr] = isoDate.split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate()
  const clamped = Math.min(dayOfMonth, lastDay)
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`
}

/**
 * Compute the latest statutory domestic B2B issue date for the given jurisdiction.
 * Uses exact calendar months, working days, tax-point anchoring, or 15th-of-following-month rules.
 */
export function computeDomesticIssueDeadline(
  spec: FinanceInvoicingJurisdictionSpec,
  supplyDate: string,
  taxPointDate: string | null,
): string {
  const rule = spec.issueDeadline.domesticB2b
  switch (rule.kind) {
    case 'calendar_days': {
      const anchor = rule.anchor === 'tax_point' ? (taxPointDate ?? supplyDate) : supplyDate
      return addCalendarDays(anchor, rule.days)
    }
    case 'working_days':
      return addWorkingDays(supplyDate, rule.days)
    case 'calendar_months':
      return addCalendarMonths(supplyDate, rule.months)
    case 'follow_month_day':
      return followMonthDay(supplyDate, rule.day)
    case 'prompt_or_follow_month_15':
      return followMonthDay(supplyDate, 15)
  }
}

/**
 * Gate standalone PDF legal issuance against 2026+ mandatory national e-invoicing and
 * fiscal clearance/reporting mandates so Nessie never finalizes an un-cleared PDF
 * where statutory clearance or structured exchange (Peppol/KSeF/SdI/e-Factura/NAV/myDATA/PA) is mandatory.
 */
export function isStandalonePdfIssuePermitted(
  spec: FinanceInvoicingJurisdictionSpec,
  params: { isDomestic: boolean; isVatRegistered: boolean; issueDate: string },
): boolean {
  const gate = spec.eInvoicing2026.pdfIssuePermitted
  if (!params.isDomestic) return gate.crossBorderB2b
  if (params.isVatRegistered) {
    if (!gate.domesticB2bVat) return false
    if (gate.phasedMandateFrom && params.issueDate >= gate.phasedMandateFrom) return false
    return true
  }
  if (!gate.domesticB2bNonVat) return false
  // Croatia Fiskalizacija 2.0 extends issuance mandate to non-VAT businesses from 1 Jan 2027.
  if (spec.countryCode === 'HR' && params.issueDate >= '2027-01-01') return false
  return true
}

/** Exact BigInt currency conversion for statutory local-currency VAT reporting. */
export function convertExactLocalAmount(
  amount: string,
  sourceCurrency: FinanceCurrency,
  targetCurrency: FinanceCurrency,
  fx: NonNullable<FinanceNativeIssueRuleInput['facts']['localTaxFx']>,
): string {
  const srcPrecision = getFinanceCurrencyPrecision(sourceCurrency)
  const dstPrecision = getFinanceCurrencyPrecision(targetCurrency)
  const srcMinor = minorAmount(sourceCurrency, amount)
  const srcUnits = BigInt(fx.sourceUnits)
  const dstUnitsScaled = decimalUnits(fx.targetUnits, 8)
  const numerator = srcMinor * dstUnitsScaled * (10n ** BigInt(dstPrecision))
  const denominator = srcUnits * (10n ** BigInt(8 + srcPrecision))
  return amountString(targetCurrency, roundHalfUp(numerator, denominator))
}

const allowedFxMethodsForCountry = (spec: FinanceInvoicingJurisdictionSpec): readonly string[] => {
  if (spec.countryCode === 'GB') return ['hmrc_period', 'market_selling']
  if (spec.countryCode === 'CZ') return ['cnb_daily', 'ecb']
  if (spec.currency !== 'EUR') return ['national_central_bank', 'ecb']
  return ['ecb', 'national_central_bank']
}

/**
 * Verify FX rate provenance and recency for statutory VAT reporting:
 * - Method must be statutorily accepted for the issuing jurisdiction (e.g. no HMRC rate for CZ).
 * - Effective date must not post-date issue date or reference tax point, and must not be stale
 *   (<= 31 days for monthly HMRC period rates; <= 7 calendar days for daily ECB / central bank rates).
 */
export function validateLocalTaxFxProvenance(
  spec: FinanceInvoicingJurisdictionSpec,
  fx: NonNullable<FinanceNativeIssueRuleInput['facts']['localTaxFx']>,
  sourceCurrency: FinanceCurrency,
  localCurrency: FinanceCurrency,
  referenceDate: string,
  issueDate: string,
): boolean {
  if (fx.sourceCurrency !== sourceCurrency || fx.targetCurrency !== localCurrency) return false
  if (!allowedFxMethodsForCountry(spec).includes(fx.method)) return false
  if (fx.effectiveDate > issueDate || fx.effectiveDate > referenceDate) return false
  const ageDays = day(referenceDate) - day(fx.effectiveDate)
  const maxAgeDays = fx.method === 'hmrc_period' ? 31 : 7
  return ageDays >= 0 && ageDays <= maxAgeDays
}

/** Normalize VAT identifier once before shape, prefix/territory, and country checksum verification. */
export function verifyCountryVatId(
  countryCode: string,
  rawValue: string,
  options?: { territory?: string; requireXiPrefix?: boolean },
): boolean {
  const spec = getFinanceInvoicingJurisdiction(countryCode)
  if (!spec) return false
  const value = normalizeTaxIdentifier(rawValue)
  if (spec.countryCode === 'GB') {
    if (options?.requireXiPrefix) {
      if (!/^XI([0-9]{9}|[0-9]{12})$/.test(value)) return false
    } else if (options?.territory === 'great_britain' && value.startsWith('XI')) {
      return false
    }
  }
  if (!new RegExp(spec.vat.vatPattern).test(value)) return false
  const handler = countryRegistry.get(spec.countryCode)
  const checks = handler.validateIdentifiers({ vatNumber: value })
  return checks.every(check => check.valid)
}

/** Validate domestic non-VAT tax identifiers (e.g. German Steuernummer under UStG §14(4)(2)). */
export function verifyDomesticTaxId(countryCode: string, rawValue: string): boolean {
  const cleaned = normalizeDomesticIdentifier(rawValue)
  if (countryCode === 'DE') return /^[0-9]{10,13}$/.test(cleaned)
  return cleaned.length >= 5 && cleaned.length <= 24
}

export function verifyCompanyRegistrationId(
  spec: FinanceInvoicingJurisdictionSpec,
  rawValue: string,
): boolean {
  const trimmed = rawValue.trim()
  const pattern = new RegExp(spec.companyRegister.registrationPattern, 'i')
  if (!pattern.test(trimmed)) return false
  const handler = countryRegistry.get(spec.countryCode)
  const checks = handler.validateIdentifiers({ companyRegistrationNumber: trimmed })
  return checks.every(check => check.valid)
}

/**
 * Compute statutory minimum retention date across accounting and VAT retention anchors.
 * Applies VAT retention to ALL VAT-registered invoices (including zero-rated, reverse-charge,
 * and exports — e.g. Czech VAT Act §35(2) 10-year rule) and distinguishes UK 3-year private vs
 * 6-year public accounting rules under Companies Act 2006 §388.
 */
export function computeStatutoryRetentionFloor(
  spec: FinanceInvoicingJurisdictionSpec,
  params: {
    legalForm: string
    vatStatus: string
    accountingPeriodEnd: string
    vatPeriodEnd: string | null
    issueDate: string
    retentionExtensionThrough: string | null
  },
): string {
  const accountingYears =
    params.legalForm === 'uk_private_limited' && spec.retention.privateCompanyAccountingYears !== undefined
      ? spec.retention.privateCompanyAccountingYears
      : spec.retention.accountingYears
  const floors = [addYears(params.accountingPeriodEnd, accountingYears)]
  const hasVatRetention = params.vatStatus === 'registered' || params.vatStatus === 'identified_person'
  if (hasVatRetention) {
    const anchor = spec.retention.vatAnchor ?? 'vat_period_end'
    if (anchor === 'issue_date') {
      floors.push(addYears(params.issueDate, spec.retention.vatYears))
    } else if (anchor === 'calendar_year_end') {
      floors.push(addYears(`${params.issueDate.slice(0, 4)}-12-31`, spec.retention.vatYears))
    } else if (params.vatPeriodEnd) {
      floors.push(addYears(params.vatPeriodEnd, spec.retention.vatYears))
    }
  }
  if (params.retentionExtensionThrough) floors.push(params.retentionExtensionThrough)
  return floors.sort().at(-1)!
}
