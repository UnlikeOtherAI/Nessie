import type { FinanceNativeIssueRuleInput } from '@nessie/schemas/finance-native-rules'
import {
  getFinanceInvoicingJurisdiction,
  type FinanceInvoicingJurisdictionSpec,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import type { FinanceCurrency } from '@nessie/schemas/finance-money'
import { createDefaultCountryFinanceRegistry } from '../finance-country/index.js'
import { amountString, decimalUnits, getFinanceCurrencyPrecision, minorAmount, roundHalfUp } from '../finance-money/exact.js'
import { addYears } from './common.js'
import { verifySupplementalEuVatChecksum } from './eu-vat-checksums.js'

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

/** Compute Easter Sunday (Gregorian) in UTC for statutory movable holiday calendars (e.g. Portugal CIVA Art. 36). */
function easterSundayUtc(year: number): Date {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const dayOfMonth = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(Date.UTC(year, month - 1, dayOfMonth))
}

const shiftUtcDate = (base: Date, days: number): string => {
  const next = new Date(base.getTime())
  next.setUTCDate(next.getUTCDate() + days)
  return formatIsoDate(next)
}

/** 13 mandatory Portuguese national public holidays (Código do Trabalho Art. 234; excludes optional Carnival). */
function portugueseNationalHolidays(year: number): ReadonlySet<string> {
  const easter = easterSundayUtc(year)
  const y = String(year).padStart(4, '0')
  return new Set([
    `${y}-01-01`, // Ano Novo
    shiftUtcDate(easter, -2), // Sexta-feira Santa
    formatIsoDate(easter), // Páscoa
    `${y}-04-25`, // Dia da Liberdade
    `${y}-05-01`, // Dia do Trabalhador
    shiftUtcDate(easter, 60), // Corpo de Deus
    `${y}-06-10`, // Dia de Portugal
    `${y}-08-15`, // Assunção de Nossa Senhora
    `${y}-10-05`, // Implantação da República
    `${y}-11-01`, // Todos os Santos
    `${y}-12-01`, // Restauração da Independência
    `${y}-12-08`, // Imaculada Conceição
    `${y}-12-25`, // Natal
  ])
}

/** Add working days skipping weekends and statutory national public holidays (e.g. Portugal CIVA Art. 36). */
export function addWorkingDays(isoDate: string, workingDays: number, countryCode?: string): string {
  const cursor = new Date(isoDate + 'T00:00:00.000Z')
  const holidayCache = new Map<number, ReadonlySet<string>>()
  const isHoliday = (date: Date): boolean => {
    if (countryCode !== 'PT') return false
    const y = date.getUTCFullYear()
    let set = holidayCache.get(y)
    if (!set) {
      set = portugueseNationalHolidays(y)
      holidayCache.set(y, set)
    }
    return set.has(formatIsoDate(date))
  }
  let remaining = workingDays
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    const dow = cursor.getUTCDay()
    if (dow !== 0 && dow !== 6 && !isHoliday(cursor)) remaining -= 1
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
    case 'immediate':
      return supplyDate
    case 'calendar_days': {
      const anchor = rule.anchor === 'tax_point' ? (taxPointDate ?? supplyDate) : supplyDate
      return addCalendarDays(anchor, rule.days)
    }
    case 'working_days':
      return addWorkingDays(supplyDate, rule.days, spec.countryCode)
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
 * where statutory clearance, structured exchange, or phased e-reporting is mandatory.
 */
export function isStandalonePdfIssuePermitted(
  spec: FinanceInvoicingJurisdictionSpec,
  params: {
    isDomestic: boolean
    isVatRegistered: boolean
    isVatGroup?: boolean
    issueDate: string
    enterpriseSizeTier?: 'large_or_eti' | 'vat_group' | 'sme_or_micro'
  },
): boolean {
  const gate = spec.eInvoicing2026.pdfIssuePermitted
  const isVatGroup = Boolean(params.isVatGroup || params.enterpriseSizeTier === 'vat_group')
  const isDeferredSmeCohort = !isVatGroup && params.enterpriseSizeTier === 'sme_or_micro'
  if (!params.isDomestic) {
    if (!gate.crossBorderB2b) return false
    const cutoff = isDeferredSmeCohort
      ? (gate.crossBorderNonVatPhasedMandateFrom ?? gate.crossBorderPhasedMandateFrom)
      : gate.crossBorderPhasedMandateFrom
    if (cutoff && params.issueDate >= cutoff) return false
    return true
  }
  if (params.isVatRegistered || isVatGroup) {
    if (!gate.domesticB2bVat) return false
    const cutoff = isDeferredSmeCohort
      ? (gate.nonVatPhasedMandateFrom ?? gate.phasedMandateFrom)
      : gate.phasedMandateFrom
    if (cutoff && params.issueDate >= cutoff) return false
    return true
  }
  if (!gate.domesticB2bNonVat) return false
  // Only apply phased cutoffs to non-VAT domestic PDFs in jurisdictions whose mandate actually covers
  // non-VAT businesses (e.g. France). Countries exempting non-VAT small businesses (DE § 34a UStDV, SK)
  // leave nonVatPhasedMandateFrom unset and remain permitted.
  if (!gate.nonVatPhasedMandateFrom) return true
  const nonVatCutoff = isDeferredSmeCohort
    ? gate.nonVatPhasedMandateFrom
    : (gate.phasedMandateFrom ?? gate.nonVatPhasedMandateFrom)
  if (params.issueDate >= nonVatCutoff) return false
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
  // UK offline rules admit only market_selling (exact tax-point date); HMRC monthly period rates require
  // a live HMRC amendment feed to verify threshold-triggered mid-month changes without false rejections.
  if (spec.countryCode === 'GB') return ['market_selling']
  if (spec.countryCode === 'CZ') return ['cnb_daily', 'ecb']
  if (spec.currency !== 'EUR') return ['national_central_bank', 'ecb']
  return ['ecb', 'national_central_bank']
}

/** Compute Orthodox Easter Sunday (Gregorian date in UTC via Meeus Julian algorithm) for Romania BNR holidays. */
function orthodoxEasterSundayUtc(year: number): Date {
  const a = year % 4
  const b = year % 7
  const c = year % 19
  const d = (19 * c + 15) % 30
  const e = (2 * a + 4 * b - d + 34) % 7
  const month = Math.floor((d + e + 114) / 31)
  const dayOfMonth = ((d + e + 114) % 31) + 1
  // Julian-to-Gregorian offset for 1900-2099 is 13 days.
  const julianAsUtc = new Date(Date.UTC(year, month - 1, dayOfMonth))
  julianAsUtc.setUTCDate(julianAsUtc.getUTCDate() + 13)
  return julianAsUtc
}

/**
 * Official central-bank non-fixing bank holidays by publishing authority
 * (ECB TARGET, ČNB, NBP, MNB, BNR, Nationalbank, Riksbank).
 */
function centralBankHolidays(year: number, method: string, countryCode: string): ReadonlySet<string> {
  const easter = easterSundayUtc(year)
  const y = String(year).padStart(4, '0')
  const base = [
    `${y}-01-01`,
    shiftUtcDate(easter, -2), // Good Friday
    shiftUtcDate(easter, 1), // Easter Monday
    `${y}-05-01`,
    `${y}-12-25`,
    `${y}-12-26`,
  ]
  if (method === 'cnb_daily' || (method === 'national_central_bank' && countryCode === 'CZ')) {
    return new Set([
      ...base,
      `${y}-05-08`, `${y}-07-05`, `${y}-07-06`, `${y}-09-28`, `${y}-10-28`, `${y}-11-17`, `${y}-12-24`,
    ])
  }
  if (method === 'national_central_bank') {
    if (countryCode === 'PL') {
      return new Set([
        `${y}-01-01`, `${y}-01-06`, shiftUtcDate(easter, 1), `${y}-05-01`, `${y}-05-03`,
        shiftUtcDate(easter, 60), `${y}-08-15`, `${y}-11-01`, `${y}-11-11`, `${y}-12-24`, `${y}-12-25`, `${y}-12-26`,
      ])
    }
    if (countryCode === 'HU') {
      return new Set([
        ...base, `${y}-03-15`, shiftUtcDate(easter, 50), `${y}-08-20`, `${y}-10-23`, `${y}-11-01`,
      ])
    }
    if (countryCode === 'RO') {
      const orthodoxEaster = orthodoxEasterSundayUtc(year)
      return new Set([
        `${y}-01-01`, `${y}-01-02`, `${y}-01-06`, `${y}-01-07`, `${y}-01-24`,
        shiftUtcDate(orthodoxEaster, -2), // Vinerea Mare (Orthodox Good Friday)
        shiftUtcDate(orthodoxEaster, 1), // A doua zi de Paști (Orthodox Easter Monday)
        `${y}-05-01`,
        shiftUtcDate(orthodoxEaster, 50), // A doua zi de Rusalii (Orthodox Pentecost Monday)
        `${y}-06-01`, `${y}-08-15`, `${y}-11-30`, `${y}-12-01`, `${y}-12-25`, `${y}-12-26`,
      ])
    }
    if (countryCode === 'DK') {
      return new Set([
        `${y}-01-01`, shiftUtcDate(easter, -3), shiftUtcDate(easter, -2), shiftUtcDate(easter, 1),
        `${y}-05-01`, shiftUtcDate(easter, 39), shiftUtcDate(easter, 40), shiftUtcDate(easter, 50),
        `${y}-06-05`, `${y}-12-24`, `${y}-12-25`, `${y}-12-26`, `${y}-12-31`,
      ])
    }
    if (countryCode === 'SE') {
      // Swedish Midsummer Eve (Midsommarafton) is always the Friday between June 19 and June 25.
      const jun19Dow = new Date(Date.UTC(year, 5, 19)).getUTCDay()
      const midsummerEveDay = 19 + ((5 - jun19Dow + 7) % 7)
      return new Set([
        ...base, `${y}-01-06`, shiftUtcDate(easter, 39), `${y}-06-06`,
        `${y}-06-${String(midsummerEveDay).padStart(2, '0')}`, `${y}-12-24`, `${y}-12-31`,
      ])
    }
  }
  return new Set(base)
}

const isCentralBankBusinessDay = (isoDate: string, method = 'ecb', countryCode = 'EU'): boolean => {
  const date = new Date(isoDate + 'T00:00:00.000Z')
  const dow = date.getUTCDay()
  if (dow === 0 || dow === 6) return false
  return !centralBankHolidays(date.getUTCFullYear(), method, countryCode).has(isoDate)
}

/** Exact immediately preceding central-bank publishing business day before `isoDate`. */
export function previousCentralBankBusinessDay(isoDate: string, method = 'ecb', countryCode = 'EU'): string {
  const cursor = new Date(isoDate + 'T00:00:00.000Z')
  for (let i = 0; i < 12; i++) {
    cursor.setUTCDate(cursor.getUTCDate() - 1)
    const candidate = formatIsoDate(cursor)
    if (isCentralBankBusinessDay(candidate, method, countryCode)) return candidate
  }
  return formatIsoDate(cursor)
}

/** Official ONS / BS 7666 UK postcode format (excludes malformed strings and incomplete prefixes). */
const UK_POSTCODE_OUTWARD = [
  '[A-PR-UWYZ][0-9]{1,2}', '[A-PR-UWYZ][A-HK-Y][0-9]{1,2}',
  '[A-PR-UWYZ][0-9][A-HJKPSTUW]', '[A-PR-UWYZ][A-HK-Y][0-9][ABEHMNPRVWXY]',
].join('|')
const UK_POSTCODE_RE = new RegExp(`^(?:GIR\\s?0AA|(?:${UK_POSTCODE_OUTWARD})\\s?[0-9][ABD-HJLNP-UW-Z]{2})$`)

/**
 * Resolve a recorded UK (`GB`) delivery address physically under the Windsor Framework / HMRC VATNIEU3100:
 * - Valid UK postcode starting with `BT` -> `'northern_ireland'`
 * - Valid UK postcode not starting with `BT` -> `'great_britain'`
 * - Missing or malformed postcode on a `GB` destination -> `'unresolved'` (must be refused)
 * - Non-`GB` or absent delivery location -> `null`
 */
export function classifyUkDeliveryDestination(
  serviceLocation: FinanceNativeIssueRuleInput['draft']['serviceLocation'],
): 'northern_ireland' | 'great_britain' | 'unresolved' | null {
  if (!serviceLocation || serviceLocation.address.countryCode.value !== 'GB') return null
  const postal = serviceLocation.address.postalCode?.value.trim().toUpperCase() ?? ''
  if (!UK_POSTCODE_RE.test(postal)) return 'unresolved'
  // BFPO postcodes (BF*) span Northern Ireland (e.g. BF1 Lisburn), GB, and overseas bases; treat as unresolved.
  if (postal.startsWith('BF')) return 'unresolved'
  return postal.startsWith('BT') ? 'northern_ireland' : 'great_britain'
}

export function isNorthernIrelandDeliveryAddress(
  serviceLocation: FinanceNativeIssueRuleInput['draft']['serviceLocation'],
): boolean {
  return classifyUkDeliveryDestination(serviceLocation) === 'northern_ireland'
}

/**
 * Verify FX rate provenance and exact in-force applicability on the statutory tax point:
 * - Method must be statutorily accepted and deterministically verifiable offline for the issuing
 *   jurisdiction (GB requires the issuer's adopted `ukVatFxMethod` to be `'market_selling'` — HMRC
 *   tertiary legislation prohibits switching away from adopted HMRC period rates without HMRC agreement,
 *   and HMRC period rates are refused offline until an authoritative HMRC amendment feed is connected).
 * - UK market selling rates must be effective on the exact tax point date.
 * - Daily central-bank rates (ECB / ČNB / national central banks) use their respective official holiday
 *   calendars and accept ONLY the exact tax-point business day or immediately preceding publishing day.
 */
export function validateLocalTaxFxProvenance(
  spec: FinanceInvoicingJurisdictionSpec,
  fx: NonNullable<FinanceNativeIssueRuleInput['facts']['localTaxFx']>,
  sourceCurrency: FinanceCurrency,
  localCurrency: FinanceCurrency,
  referenceDate: string,
  issueDate: string,
  adoptedUkFxMethod?: 'market_selling' | 'hmrc_period',
): boolean {
  if (fx.sourceCurrency !== sourceCurrency || fx.targetCurrency !== localCurrency) return false
  if (spec.countryCode === 'GB' && adoptedUkFxMethod !== 'market_selling') return false
  if (!allowedFxMethodsForCountry(spec).includes(fx.method)) return false
  if (fx.effectiveDate > issueDate || fx.effectiveDate > referenceDate) return false
  if (fx.method === 'market_selling') {
    return fx.effectiveDate === referenceDate
  }
  if (!isCentralBankBusinessDay(fx.effectiveDate, fx.method, spec.countryCode)) return false
  const prevBusinessDay = previousCentralBankBusinessDay(referenceDate, fx.method, spec.countryCode)
  if (isCentralBankBusinessDay(referenceDate, fx.method, spec.countryCode)) {
    return fx.effectiveDate === referenceDate || fx.effectiveDate === prevBusinessDay
  }
  return fx.effectiveDate === prevBusinessDay
}

/** Normalize VAT identifier once before shape, prefix/territory, and mandatory check-digit verification. */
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
  if (checks.length === 0 || !checks.every(check => check.valid)) return false
  if (checks.every(check => check.verificationLevel === 'checksum_verified')) return true
  return verifySupplementalEuVatChecksum(spec.countryCode, value) === true
}

/** Validate domestic non-VAT tax identifiers (e.g. German Steuernummer under UStG §14(4)(2) / UStDV §34a). */
export function verifyDomesticTaxId(countryCode: string, rawValue: string): boolean {
  const cleaned = normalizeDomesticIdentifier(rawValue)
  if (countryCode === 'DE') return /^[0-9]{10,13}$/.test(cleaned)
  return cleaned.length >= 5 && cleaned.length <= 24
}

/**
 * Validate German Kleinunternehmer-Identifikationsnummer
 * (KU-IdNr., § 19a UStG / § 34a UStDV: DE + 9 digits + optional -EX).
 */
export function verifyGermanKleinunternehmerId(rawValue: string): boolean {
  const normalized = rawValue.trim().toUpperCase()
  if (!/^DE[0-9]{9}-?EX$/.test(normalized)) return false
  return verifyCountryVatId('DE', normalized.slice(0, 11))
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
  const accountingAnchorDate = spec.retention.accountingAnchor === 'issue_date'
    ? params.issueDate
    : params.accountingPeriodEnd
  const floors = [addYears(accountingAnchorDate, accountingYears)]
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
