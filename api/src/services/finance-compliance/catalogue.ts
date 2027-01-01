import { EU_UK_COUNTRY_CODES, type EuUkCountryCode } from '@nessie/schemas/finance-entities'
import type {
  ComplianceCadence,
  ComplianceExportFormat,
  ComplianceObligationCategory,
  CountryCatalogueEntry,
  CountryExportObligationSpec,
  CountryNationalRegisterSpec,
  GbVatSchedule,
} from '@nessie/schemas/finance-compliance'
import { WEST_CENTRAL_CATALOGUE } from './catalogue-west-central.js'
import { NORTH_SOUTH_EAST_CATALOGUE } from './catalogue-north-south-east.js'

export const COUNTRY_COMPLIANCE_CATALOGUE: Record<EuUkCountryCode, CountryCatalogueEntry> = {
  ...WEST_CENTRAL_CATALOGUE,
  ...NORTH_SOUTH_EAST_CATALOGUE,
}

export function getCountryComplianceCatalogue(countryCode: EuUkCountryCode): CountryCatalogueEntry {
  return COUNTRY_COMPLIANCE_CATALOGUE[countryCode]
}

export function listAllCountryComplianceCatalogues(): CountryCatalogueEntry[] {
  return EU_UK_COUNTRY_CODES.map(code => COUNTRY_COMPLIANCE_CATALOGUE[code])
}

export function getPrimaryNationalRegister(countryCode: EuUkCountryCode): CountryNationalRegisterSpec {
  const entry = COUNTRY_COMPLIANCE_CATALOGUE[countryCode]
  return entry.registers[0]!
}

export function buildRegisterPortalUrl(
  register: CountryNationalRegisterSpec,
  externalCompanyId: string,
): string {
  return register.portalUrlTemplate.replace('{id}', encodeURIComponent(externalCompanyId.trim()))
}

export type GeneratedObligationSeed = {
  obligationCode: string
  periodKey: string
  title: string
  category: ComplianceObligationCategory
  exportFormat: ComplianceExportFormat
  exportDialect: string
  authority: string
  cadence: ComplianceCadence
  periodStart: string | null
  periodEnd: string | null
  statutoryDueDate: string
  defaultReminderDays: number[]
}

export interface GenerateStatutoryObligationsInput {
  countryCode: EuUkCountryCode
  taxYear: number
  gbVatSchedule?: GbVatSchedule
  vatRegistered: boolean
  entityKind: string
  fiscalYearStartMonth: number
  fiscalYearStartDay: number
}

const VAT_CATEGORIES: ReadonlySet<ComplianceObligationCategory> = new Set([
  'vat',
  'vat_ledger',
  'ec_sales',
  'intrastat',
])

const CORPORATE_ONLY_CATEGORIES: ReadonlySet<ComplianceObligationCategory> = new Set([
  'cit',
  'cit_advance',
  'annual_accounts',
  'confirmation_statement',
])

type CustomQuarterDue = { month: number; day: number | 'last'; nextYear?: boolean }

type PeriodDueRule =
  | { kind: 'after_period'; months: number; day: number | 'last'; extraDays?: number }
  | { kind: 'fixed_next_year'; month: number; day: number; nonCalMonths?: number; nonCalExtraDays?: number }
  | { kind: 'after_fy_end'; months: number; extraDays?: number }
  | { kind: 'after_fy_end_day'; months: number; day: number | 'last' }
  | {
      kind: 'quarterly_custom'
      quarters: readonly [CustomQuarterDue, CustomQuarterDue, CustomQuarterDue, CustomQuarterDue]
    }

const m = (months: number, day: number | 'last', extraDays?: number): PeriodDueRule =>
  ({ kind: 'after_period', months, day, extraDays })
const f = (month: number, day: number, nonCalMonths?: number, nonCalExtraDays?: number): PeriodDueRule =>
  ({ kind: 'fixed_next_year', month, day, nonCalMonths, nonCalExtraDays })
const fy = (months: number, extraDays?: number): PeriodDueRule =>
  ({ kind: 'after_fy_end', months, extraDays })
const fyd = (months: number, day: number | 'last'): PeriodDueRule =>
  ({ kind: 'after_fy_end_day', months, day })

const DUE_RULES: Record<string, PeriodDueRule> = {
  // GB
  gb_vat_mtd: m(1, 'last', 7), gb_cit_ct600: fy(12), gb_annual_accounts: fy(9),
  gb_confirmation_stmt: fy(0, 14), gb_payroll_fps: m(0, 'last'),
  gb_payroll_annual: f(4, 19), gb_ec_sales_ni: m(1, 21),
  // IE
  ie_vat3: m(1, 23), ie_vat_rtd: fyd(1, 23), ie_cit_ct1: fyd(9, 23),
  ie_annual_return: fy(9, 56), ie_annual_accounts: fy(9, 56),
  ie_payroll_modern: m(0, 'last'), ie_vies: m(1, 23),
  // FR
  fr_tva_ca3: m(1, 20), fr_fec_export: fy(4), fr_is_liasse: f(5, 15),
  fr_annual_accounts: fy(7), fr_dsn: m(1, 15), fr_deb_des: m(1, 14),
  // BE
  be_vat_intervat: m(1, 25), be_vat_listing: f(3, 31), be_cit_biztax: fy(9),
  be_annual_accounts: fy(7), be_payroll_dmfa: m(1, 'last'), be_ec_sales: m(1, 25),
  // NL
  nl_btw: m(1, 'last'), nl_xaf_auditfile: fy(5), nl_vpb: fy(5),
  nl_annual_accounts: fy(12), nl_loonheffingen: m(1, 'last'), nl_icp: m(1, 'last'),
  // LU
  lu_tva: m(1, 15), lu_faia_saft: fy(7), lu_cit_irc: f(12, 31),
  lu_annual_accounts: fy(7), lu_payroll_rts: m(1, 10), lu_ec_sales: m(1, 25),
  // DE
  de_ustva: m(1, 10), de_datev_gobd: m(1, 10), de_kst_ebilanz: f(7, 31),
  de_annual_accounts: fy(12), de_lohnsteuer: m(1, 10), de_zm: m(1, 25),
  // AT
  at_uva: m(2, 15), at_saft: fy(6), at_kst: f(6, 30),
  at_annual_accounts: fy(9), at_payroll_l16: m(1, 15), at_zm: m(1, 'last'),
  // CZ
  cz_dph: m(1, 25), cz_kh: m(1, 25), cz_sh: m(1, 25), cz_dppo: f(5, 1),
  cz_annual_accounts: fy(12), cz_payroll_jhmz: m(1, 20), cz_payroll_annual: f(3, 20),
  // SK
  sk_dph: m(1, 25), sk_kv_dph: m(1, 25), sk_sh: m(1, 25),
  sk_dppo: fy(3), sk_annual_accounts: fy(6), sk_payroll_sp: m(1, 'last'),
  // PL
  pl_jpk_v7m: m(1, 25), pl_jpk_cit: fy(3), pl_cit8: fy(3),
  pl_annual_accounts: fy(6, 15), pl_zus_dra: m(1, 15), pl_vat_ue: m(1, 25),
  // HU
  hu_afa_65: m(1, 20), hu_tao: f(5, 31), hu_annual_accounts: f(5, 31),
  hu_payroll_08: m(1, 12), hu_a60: m(1, 20),
  // DK, SE, FI
  dk_moms: m(3, 1), dk_saft: fy(6), dk_cit_di: fy(6),
  dk_annual_accounts: fy(6), dk_eindkomst: m(1, 10), dk_eu_salg: m(1, 25),
  se_moms: m(2, 12), se_sie4: fy(6), se_ink2: f(7, 1),
  se_annual_accounts: fy(7), se_agi: m(1, 12), se_ps: m(1, 25),
  fi_alv: m(2, 12), fi_cit_6b: fy(4), fi_annual_accounts: fy(8),
  fi_tulorekisteri: m(1, 5), fi_eu_summary: m(1, 20),
  // EE, LV, LT
  ee_kmd: m(1, 20), ee_kmd_inf: m(1, 20), ee_tsd: m(1, 10),
  ee_cit_tsd: m(1, 10), ee_annual_accounts: fy(6), ee_vd: m(1, 20),
  lv_pvn: m(1, 20), lv_uin: m(1, 20), lv_annual_accounts: fy(4),
  lv_vsaoi_iin: m(1, 17), lv_pvn2: m(1, 20),
  lt_fr0600: m(1, 25), lt_isaf: m(1, 20), lt_saft: fy(6),
  lt_pln204: f(6, 15), lt_annual_accounts: fy(5), lt_sam: m(1, 15), lt_fr0564: m(1, 25),
  // ES, PT, IT
  es_mod303: m(1, 20), es_mod200: fy(6, 25), es_annual_accounts: fy(7),
  es_mod111: m(1, 20), es_mod349: m(1, 20),
  pt_iva: m(2, 20), pt_saft_faturacao: m(1, 5), pt_irc_m22: f(5, 31),
  pt_ies: f(7, 15), pt_dmr: m(1, 10), pt_recap: m(1, 20),
  it_lipe: {
    kind: 'quarterly_custom',
    quarters: [
      { month: 5, day: 31 },
      { month: 9, day: 30 },
      { month: 11, day: 30 },
      { month: 2, day: 'last', nextYear: true },
    ],
  },
  it_iva_annuale: f(4, 30), it_ires_sc: f(10, 31),
  it_annual_accounts: fy(5), it_uniemens_f24: m(1, 16), it_intrastat: m(1, 25),
  // GR, CY, MT
  gr_f2_vat: m(1, 'last'), gr_cit_n: f(7, 15), gr_annual_accounts: fy(9),
  gr_apd_fmy: m(1, 'last'), gr_f4_vies: m(1, 26),
  cy_vat: m(2, 10), cy_cit_td4: fy(15), cy_annual_return: fy(12),
  cy_annual_accounts: fy(12), cy_paye_td7: f(7, 31), cy_si_monthly: m(1, 'last'), cy_vies: m(1, 15),
  mt_vat: m(2, 15, 7), mt_cit: fy(9), mt_annual_return: fy(1, 42),
  mt_annual_accounts: fy(10, 42), mt_fss_fs5: m(1, 'last'), mt_fss_fs7: f(2, 15), mt_recap: m(1, 15),
  // RO, BG, HR, SI
  ro_d300: m(1, 25), ro_d406_saft: m(1, 'last'), ro_d101: f(6, 25),
  ro_annual_accounts: f(5, 30), ro_d112: m(1, 25), ro_d390: m(1, 25),
  bg_vat_deklar: m(1, 14), bg_saft: m(1, 14), bg_cit_zkpo: f(6, 30),
  bg_annual_accounts: f(9, 30), bg_payroll_d1_d6: m(1, 25), bg_vies: m(1, 14),
  hr_pdv: m(1, 20), hr_pd_cit: f(4, 30), hr_annual_accounts: f(4, 30),
  hr_joppd: m(1, 15), hr_zp: m(1, 20),
  si_ddvo: m(1, 'last'), si_kir_kpr: m(1, 'last'), si_ddpo: f(3, 31),
  si_annual_accounts: f(3, 31), si_rek_o: m(0, 'last'), si_rp_o: m(1, 20),
}

const pad2 = (n: number): string => String(n).padStart(2, '0')
const formatUtcDate = (d: Date): string =>
  `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`

const parseUtcDate = (isoDate: string): Date => {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d!))
}

const lastDayOfMonth = (year: number, month1: number): number =>
  new Date(Date.UTC(year, month1, 0)).getUTCDate()

const addDaysUtc = (isoDate: string, days: number): string => {
  const dt = parseUtcDate(isoDate)
  dt.setUTCDate(dt.getUTCDate() + days)
  return formatUtcDate(dt)
}

const addMonthsToYm = (year: number, month1: number, add: number): [number, number] => {
  const total = year * 12 + (month1 - 1) + add
  return [Math.floor(total / 12), (total % 12) + 1]
}

const addMonthsUtc = (isoDate: string, months: number): string => {
  const [y, m, d] = isoDate.split('-').map(Number)
  const [ty, tm] = addMonthsToYm(y!, m!, months)
  const clamped = Math.min(d!, lastDayOfMonth(ty, tm))
  return `${ty}-${pad2(tm)}-${pad2(clamped)}`
}

export function shiftWeekendToMonday(isoDate: string): string {
  const dt = parseUtcDate(isoDate)
  const dow = dt.getUTCDay()
  if (dow === 6) {
    dt.setUTCDate(dt.getUTCDate() + 2)
  } else if (dow === 0) {
    dt.setUTCDate(dt.getUTCDate() + 1)
  }
  return formatUtcDate(dt)
}

function makeSeed(
  spec: CountryExportObligationSpec,
  periodKey: string,
  title: string,
  periodStart: string | null,
  periodEnd: string | null,
  rawDueDate: string,
): GeneratedObligationSeed {
  return {
    obligationCode: spec.obligationCode,
    periodKey,
    title,
    category: spec.category,
    exportFormat: spec.exportFormat,
    exportDialect: spec.exportDialect,
    authority: spec.authority,
    cadence: spec.cadence,
    periodStart,
    periodEnd,
    // HMRC requires both the return and payment by the actual date, even on a weekend.
    statutoryDueDate: spec.obligationCode === 'gb_vat_mtd' ? rawDueDate : shiftWeekendToMonday(rawDueDate),
    defaultReminderDays: [...spec.defaultReminderDays],
  }
}

function resolvePeriodDue(endYear: number, endMonth1: number, rule: PeriodDueRule): string {
  if (rule.kind === 'after_period') {
    const [ty, tm] = addMonthsToYm(endYear, endMonth1, rule.months)
    const day = rule.day === 'last' ? lastDayOfMonth(ty, tm) : Math.min(rule.day, lastDayOfMonth(ty, tm))
    const base = `${ty}-${pad2(tm)}-${pad2(day)}`
    return rule.extraDays ? addDaysUtc(base, rule.extraDays) : base
  }
  return `${endYear}-${pad2(endMonth1)}-${pad2(lastDayOfMonth(endYear, endMonth1))}`
}

function resolveAnnualDue(
  fyEnd: string,
  rule: PeriodDueRule,
  category: ComplianceObligationCategory,
): string {
  const fyEndYear = Number(fyEnd.slice(0, 4))
  const isCalendarFy = fyEnd.endsWith('-12-31')
  let resolved: string
  if (rule.kind === 'fixed_next_year') {
    if (isCalendarFy) {
      const y = fyEndYear + 1
      resolved = `${y}-${pad2(rule.month)}-${pad2(Math.min(rule.day, lastDayOfMonth(y, rule.month)))}`
    } else if (category === 'payroll_annual') {
      const dayInFyEndYear = Math.min(rule.day, lastDayOfMonth(fyEndYear, rule.month))
      const candidate = `${fyEndYear}-${pad2(rule.month)}-${pad2(dayInFyEndYear)}`
      const y = candidate > fyEnd ? fyEndYear : fyEndYear + 1
      resolved = `${y}-${pad2(rule.month)}-${pad2(Math.min(rule.day, lastDayOfMonth(y, rule.month)))}`
    } else {
      const monthsAfter = rule.nonCalMonths ?? rule.month
      const shifted = addMonthsUtc(fyEnd, monthsAfter)
      resolved = rule.nonCalExtraDays ? addDaysUtc(shifted, rule.nonCalExtraDays) : shifted
    }
  } else if (rule.kind === 'after_fy_end_day') {
    const [ey, em] = fyEnd.split('-').map(Number)
    const [ty, tm] = addMonthsToYm(ey!, em!, rule.months)
    const day = rule.day === 'last' ? lastDayOfMonth(ty, tm) : Math.min(rule.day, lastDayOfMonth(ty, tm))
    resolved = `${ty}-${pad2(tm)}-${pad2(day)}`
  } else if (rule.kind === 'after_fy_end') {
    const shifted = addMonthsUtc(fyEnd, rule.months)
    resolved = rule.extraDays ? addDaysUtc(shifted, rule.extraDays) : shifted
  } else {
    const [y, mo] = fyEnd.split('-').map(Number)
    resolved = resolvePeriodDue(y!, mo!, rule)
  }
  if (resolved <= fyEnd) {
    resolved = addMonthsUtc(fyEnd, 1)
  }
  return resolved
}

function defaultRuleFor(spec: CountryExportObligationSpec): PeriodDueRule {
  if (spec.cadence === 'monthly' || spec.cadence === 'bi_monthly' || spec.cadence === 'quarterly') {
    return { kind: 'after_period', months: 1, day: 20 }
  }
  if (spec.category === 'annual_accounts') return { kind: 'after_fy_end', months: 9 }
  if (spec.category === 'cit') return { kind: 'after_fy_end', months: 6 }
  return { kind: 'after_fy_end', months: 3 }
}

function computeFiscalBounds(
  taxYear: number,
  startMonth: number,
  startDay: number,
): { fyStart: string; fyEnd: string } {
  const m = Math.min(12, Math.max(1, startMonth))
  const d = Math.min(lastDayOfMonth(taxYear, m), Math.max(1, startDay))
  const fyStart = `${taxYear}-${pad2(m)}-${pad2(d)}`
  const nextStart = `${taxYear + 1}-${pad2(m)}-${pad2(Math.min(d, lastDayOfMonth(taxYear + 1, m)))}`
  return { fyStart, fyEnd: addDaysUtc(nextStart, -1) }
}

export function generateStatutoryObligationsForYear(
  input: GenerateStatutoryObligationsInput,
): GeneratedObligationSeed[] {
  const entry = getCountryComplianceCatalogue(input.countryCode)
  const { fyStart, fyEnd } = computeFiscalBounds(
    input.taxYear,
    input.fiscalYearStartMonth,
    input.fiscalYearStartDay,
  )
  const seeds: GeneratedObligationSeed[] = []

  for (const spec of entry.exports) {
    if (!input.vatRegistered && VAT_CATEGORIES.has(spec.category)) continue
    if (
      (input.entityKind === 'personal' || input.entityKind === 'sole_trader')
      && CORPORATE_ONLY_CATEGORIES.has(spec.category)
    ) {
      continue
    }
    if (
      spec.category === 'confirmation_statement'
      && input.entityKind !== 'company'
      && input.entityKind !== 'branch'
    ) {
      continue
    }
    if (
      spec.cadence === 'real_time'
      || spec.cadence === 'event_triggered'
      || spec.cadence === 'event_driven'
    ) {
      continue
    }

    const rule = DUE_RULES[spec.obligationCode] ?? defaultRuleFor(spec)
    if (spec.obligationCode === 'gb_vat_mtd') {
      // The selected year identifies the period end. A January quarter starts in November.
      const schedule = input.gbVatSchedule ?? 'mar'
      if (schedule === 'manual') continue
      const span = schedule === 'monthly' ? 1 : 3
      const firstEnd = { monthly: 1, jan: 1, feb: 2, mar: 3 }[schedule]
      for (let month = firstEnd, q = 1; month <= 12; month += span, q++) {
        const [startYear, startMonth] = addMonthsToYm(input.taxYear, month, 1 - span)
        const start = startYear + '-' + pad2(startMonth) + '-01'
        const end = input.taxYear + '-' + pad2(month) + '-' + lastDayOfMonth(input.taxYear, month)
        const key = input.taxYear + '-' + (span === 1 ? pad2(month) : 'Q' + q)
        const due = resolvePeriodDue(input.taxYear, month, rule)
        const seed = makeSeed(spec, key, spec.title + ' · ' + start + ' – ' + end, start, end, due)
        seeds.push({ ...seed, cadence: span === 1 ? 'monthly' : 'quarterly' })
      }
      continue
    }

    if (spec.cadence === 'monthly') {
      for (let month = 1; month <= 12; month += 1) {
        const key = `${input.taxYear}-${pad2(month)}`
        const start = `${key}-01`
        const end = `${key}-${pad2(lastDayOfMonth(input.taxYear, month))}`
        const due = resolvePeriodDue(input.taxYear, month, rule)
        seeds.push(makeSeed(spec, key, `${spec.title} (${key})`, start, end, due))
      }
    } else if (spec.cadence === 'bi_monthly') {
      for (let p = 0; p < 6; p += 1) {
        const startMonth = p * 2 + 1
        const endMonth = startMonth + 1
        const key = `${input.taxYear}-${pad2(startMonth)}-${pad2(endMonth)}`
        const start = `${input.taxYear}-${pad2(startMonth)}-01`
        const end = `${input.taxYear}-${pad2(endMonth)}-${pad2(lastDayOfMonth(input.taxYear, endMonth))}`
        const due = resolvePeriodDue(input.taxYear, endMonth, rule)
        seeds.push(makeSeed(spec, key, `${spec.title} (${key})`, start, end, due))
      }
    } else if (spec.cadence === 'quarterly') {
      for (let q = 1; q <= 4; q += 1) {
        const startMonth = (q - 1) * 3 + 1
        const endMonth = q * 3
        const key = `${input.taxYear}-Q${q}`
        const start = `${input.taxYear}-${pad2(startMonth)}-01`
        const end = `${input.taxYear}-${pad2(endMonth)}-${pad2(lastDayOfMonth(input.taxYear, endMonth))}`
        const due = rule.kind === 'quarterly_custom'
          ? (() => {
              const cfg = rule.quarters[q - 1]!
              const y = cfg.nextYear ? input.taxYear + 1 : input.taxYear
              const day = cfg.day === 'last'
                ? lastDayOfMonth(y, cfg.month)
                : Math.min(cfg.day, lastDayOfMonth(y, cfg.month))
              return `${y}-${pad2(cfg.month)}-${pad2(day)}`
            })()
          : resolvePeriodDue(input.taxYear, endMonth, rule)
        seeds.push(makeSeed(spec, key, `${spec.title} (${key})`, start, end, due))
      }
    } else if (spec.cadence === 'annual') {
      const key = String(input.taxYear)
      const due = resolveAnnualDue(fyEnd, rule, spec.category)
      seeds.push(makeSeed(spec, key, `${spec.title} (${key})`, fyStart, fyEnd, due))
    }
  }

  return seeds
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const EVENT_TRIGGERED_CADENCES: ReadonlySet<ComplianceCadence> = new Set([
  'event_triggered',
  'event_driven',
  'real_time',
])

const EVENT_DUE_OFFSETS: Readonly<Record<string, { daysAfter: number; rollWeekendForward: boolean }>> = {
  gb_payroll_fps: { daysAfter: 0, rollWeekendForward: false },
  fi_tulorekisteri: { daysAfter: 5, rollWeekendForward: true },
}

export interface CreateEventTriggeredObligationInput {
  countryCode: EuUkCountryCode
  obligationCode: string
  /** ISO date (YYYY-MM-DD) of the triggering event, e.g. employee payday or invoice issue date. */
  eventDate: string
  /** Optional disambiguator when multiple events happen on the same date (e.g. payroll run ID). */
  eventId?: string
  /** Optional explicit due date override (YYYY-MM-DD). */
  dueDateOverride?: string
}

/**
 * Builds a statutory obligation seed for an event-triggered or real-time filing
 * (such as UK HMRC RTI FPS on/before payday or Finnish Tulorekisteri within 5 days of payment)
 * that is intentionally omitted from static annual calendar generation.
 */
export function createEventTriggeredObligation(
  input: CreateEventTriggeredObligationInput,
): GeneratedObligationSeed {
  if (!ISO_DATE_RE.test(input.eventDate)) {
    throw new Error(`Invalid eventDate "${input.eventDate}": expected YYYY-MM-DD`)
  }
  if (input.dueDateOverride !== undefined && !ISO_DATE_RE.test(input.dueDateOverride)) {
    throw new Error(`Invalid dueDateOverride "${input.dueDateOverride}": expected YYYY-MM-DD`)
  }
  const entry = getCountryComplianceCatalogue(input.countryCode)
  const spec = entry.exports.find(e => e.obligationCode === input.obligationCode)
  if (!spec) {
    throw new Error(`Unknown obligationCode "${input.obligationCode}" for ${input.countryCode}`)
  }
  if (!EVENT_TRIGGERED_CADENCES.has(spec.cadence)) {
    throw new Error(`Obligation "${spec.obligationCode}" has cadence "${spec.cadence}", not event-triggered`)
  }
  const rule = EVENT_DUE_OFFSETS[spec.obligationCode] ?? { daysAfter: 0, rollWeekendForward: false }
  const rawDue = input.dueDateOverride ?? (rule.daysAfter === 0
    ? input.eventDate
    : addDaysUtc(input.eventDate, rule.daysAfter))
  const statutoryDueDate = input.dueDateOverride || !rule.rollWeekendForward
    ? rawDue
    : shiftWeekendToMonday(rawDue)
  const suffix = input.eventId?.trim()
  const periodKey = (suffix ? `${input.eventDate}-${suffix}` : input.eventDate).slice(0, 40)
  return {
    obligationCode: spec.obligationCode,
    periodKey,
    title: `${spec.title} (${input.eventDate})`,
    category: spec.category,
    exportFormat: spec.exportFormat,
    exportDialect: spec.exportDialect,
    authority: spec.authority,
    cadence: spec.cadence,
    periodStart: input.eventDate,
    periodEnd: input.eventDate,
    statutoryDueDate,
    defaultReminderDays: [...spec.defaultReminderDays],
  }
}
