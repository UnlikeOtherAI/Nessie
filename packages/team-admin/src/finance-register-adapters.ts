import { safeFetch } from '@nessie/runtime'
import { companiesHouseApiKey } from './companies-house-key.js'
import {
  RegisterSnapshotSchema,
  type ComplianceObligationStatus,
  type RegisterChangeType,
  type RegisterDiffEntry,
  type RegisterSnapshot,
} from '@nessie/schemas/finance-compliance'

export type RegisterFetchFn = typeof safeFetch
export interface RegisterFetchOptions { fetchFn?: RegisterFetchFn; apiKey?: string }
export interface NationalRegisterAdapter {
  readonly registerCode: string
  readonly supportsLiveFetch: boolean
  fetchSnapshot(externalCompanyId: string, opts?: RegisterFetchOptions): Promise<RegisterSnapshot>
}

export class RegisterFetchError extends Error {
  constructor(
    public readonly registerCode: string,
    public readonly code: 'missing_api_key' | 'http_error' | 'invalid_payload' | 'not_found',
    message?: string,
    public readonly status?: number,
  ) { super(message ?? `${registerCode}_${code}`) }
}

export const LIVE_REGISTER_CODES: ReadonlySet<string> = new Set([
  'cz_ares', 'gb_companies_house', 'fr_annuaire_entreprises', 'fi_prh_ytj',
])
export const DEFAULT_REMINDER_DAYS = [30, 14, 7, 3, 1] as const
const MS_PER_DAY = 86_400_000

const DIFF_FIELDS: ReadonlyArray<{ key: keyof RegisterSnapshot; label: string }> = [
  { key: 'legalName', label: 'Legal name' },
  { key: 'companyStatus', label: 'Company status' },
  { key: 'registeredAddress', label: 'Registered address' },
  { key: 'vatNumber', label: 'VAT number' },
  { key: 'vatStatus', label: 'VAT status' },
  { key: 'accountsNextDue', label: 'Accounts due date' },
  { key: 'confirmationNextDue', label: 'Confirmation statement due date' },
  { key: 'officersSummary', label: 'Officers' },
]

export type RegisterObligationCategory = 'annual_accounts' | 'confirmation_statement'
export interface CanonicalRegisterObligationSpec {
  obligationCode: string
  title: string
  category: RegisterObligationCategory
  authority: string
}

const CANONICAL_REGISTER_OBLIGATIONS: Record<
  string,
  Partial<Record<RegisterObligationCategory, { code: string; title: string }>>
> = {
  GB: {
    annual_accounts: { code: 'gb_annual_accounts', title: 'Statutory Annual Accounts' },
    confirmation_statement: { code: 'gb_confirmation_stmt', title: 'Confirmation Statement (CS01)' },
  },
  IE: {
    annual_accounts: { code: 'ie_annual_accounts', title: 'Statutory Financial Statements' },
    confirmation_statement: { code: 'ie_annual_return', title: 'CRO B1 Annual Return' },
  },
  CY: {
    annual_accounts: { code: 'cy_annual_accounts', title: 'Audited Financial Statements' },
    confirmation_statement: { code: 'cy_annual_return', title: 'DRCOR Annual Return (HE32)' },
  },
  MT: {
    annual_accounts: { code: 'mt_annual_accounts', title: 'Audited Financial Statements' },
    confirmation_statement: { code: 'mt_annual_return', title: 'MBR Annual Return' },
  },
}

export function resolveRegisterObligationSpec(
  countryCode: string,
  category: RegisterObligationCategory,
  fallbackAuthority: string,
  catalogueMatch?: { obligationCode: string; title: string; authority: string } | null,
): CanonicalRegisterObligationSpec {
  if (catalogueMatch) {
    return {
      obligationCode: catalogueMatch.obligationCode,
      title: catalogueMatch.title,
      category,
      authority: catalogueMatch.authority,
    }
  }
  const upper = countryCode.toUpperCase()
  const lower = countryCode.toLowerCase()
  const known = CANONICAL_REGISTER_OBLIGATIONS[upper]?.[category]
  if (known) {
    return { obligationCode: known.code, title: known.title, category, authority: fallbackAuthority }
  }
  const isAcc = category === 'annual_accounts'
  return {
    obligationCode: isAcc ? `${lower}_annual_accounts` : `${lower}_confirmation_stmt`,
    title: isAcc ? `${upper} Annual Accounts` : `${upper} Confirmation Statement`,
    category, authority: fallbackAuthority,
  }
}

type JsonRecord = Record<string, unknown>
const isRecord = (v: unknown): v is JsonRecord => typeof v === 'object' && v !== null && !Array.isArray(v)
const asString = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const toIsoDate = (v: unknown): string | null => /^(\d{4}-\d{2}-\d{2})/.exec(asString(v) ?? '')?.[1] ?? null
const clip = (v: string | null | undefined, max: number): string | undefined =>
  v ? (v.length <= max ? v : v.slice(0, max)) : undefined
const todayIsoUtc = (): string => new Date().toISOString().slice(0, 10)
const stripUndefined = <T extends Record<string, unknown>>(obj: T): T =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T

async function fetchJson(
  registerCode: string,
  url: string,
  headers: Record<string, string>,
  opts?: RegisterFetchOptions,
): Promise<unknown> {
  const response = await (opts?.fetchFn ?? safeFetch)(url, { method: 'GET', headers })
  if (response.status === 404) {
    throw new RegisterFetchError(registerCode, 'not_found', `${registerCode}_company_not_found`, 404)
  }
  if (!response.ok) {
    throw new RegisterFetchError(registerCode, 'http_error', `${registerCode}_http_${response.status}`, response.status)
  }
  try {
    return await response.json()
  } catch {
    throw new RegisterFetchError(registerCode, 'invalid_payload', `${registerCode}_invalid_json`)
  }
}

const mapCzStatus = (v: unknown): string | undefined => {
  const raw = asString(v)?.toLowerCase()
  return !raw ? undefined : raw === 'aktivni' ? 'active' : raw
}
const mapCzVat = (v: unknown): 'registered' | 'not_registered' | undefined => {
  const raw = asString(v)?.toLowerCase()
  if (raw === 'aktivni') return 'registered'
  if (raw === 'neexistujici') return 'not_registered'
  return undefined
}

const normalizeCzIco = (raw: string): string => {
  const digits = raw.replace(/\D/g, '')
  return digits.length > 0 && digits.length <= 8 ? digits.padStart(8, '0') : raw.trim()
}

export class CzAresRegisterAdapter implements NationalRegisterAdapter {
  readonly registerCode = 'cz_ares'
  readonly supportsLiveFetch = true

  async fetchSnapshot(externalCompanyId: string, opts?: RegisterFetchOptions): Promise<RegisterSnapshot> {
    const requestedIco = normalizeCzIco(externalCompanyId)
    const base = 'https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty'
    const payload = await fetchJson(this.registerCode, `${base}/${encodeURIComponent(requestedIco)}`, {
      Accept: 'application/json',
    }, opts)
    if (!isRecord(payload)) throw new RegisterFetchError(this.registerCode, 'invalid_payload')
    const hasIcoField = Object.prototype.hasOwnProperty.call(payload, 'ico')
      || Object.prototype.hasOwnProperty.call(payload, 'icoId')
    const rawReturnedIco = asString(payload.ico)
      ?? (typeof payload.ico === 'number' ? String(payload.ico) : null)
      ?? asString(payload.icoId)
    if (hasIcoField && (!rawReturnedIco || normalizeCzIco(rawReturnedIco) !== requestedIco)) {
      throw new RegisterFetchError(
        this.registerCode,
        'invalid_payload',
        `${this.registerCode}_ico_mismatch:${rawReturnedIco ?? 'missing'}!=${requestedIco}`,
      )
    }
    const sidlo = isRecord(payload.sidlo) ? payload.sidlo : null
    const reg = isRecord(payload.seznamRegistraci) ? payload.seznamRegistraci : null
    const vatStatus = mapCzVat(reg?.stavZdrojeDph)
    const dic = clip(asString(payload.dic), 80)
    return RegisterSnapshotSchema.parse(stripUndefined({
      legalName: clip(asString(payload.obchodniJmeno), 240),
      companyStatus: clip(mapCzStatus(reg?.stavZdrojeVr), 80),
      registeredAddress: clip(asString(sidlo?.textovaAdresa), 400),
      vatNumber: dic ?? (vatStatus === 'not_registered' ? null : undefined),
      vatStatus,
      publishedDate: toIsoDate(payload.datumAktualizace) ?? todayIsoUtc(),
      sourceNote: 'CZ ARES public open API',
    }))
  }
}

const formatUkAddress = (address: unknown): string | undefined => {
  if (!isRecord(address)) return undefined
  const keys = ['address_line_1', 'address_line_2', 'locality', 'region', 'postal_code', 'country'] as const
  const parts = keys.map(k => asString(address[k])).filter((p): p is string => p !== null)
  return parts.length > 0 ? parts.join(', ') : undefined
}

export class GbCompaniesHouseRegisterAdapter implements NationalRegisterAdapter {
  readonly registerCode = 'gb_companies_house'
  readonly supportsLiveFetch = true

  async fetchSnapshot(externalCompanyId: string, opts?: RegisterFetchOptions): Promise<RegisterSnapshot> {
    const apiKey = (opts?.apiKey ?? companiesHouseApiKey() ?? '').trim()
    if (!apiKey) throw new Error('companies_house_api_key_missing')
    const url = `https://api.company-information.service.gov.uk/company/${encodeURIComponent(externalCompanyId.trim())}`
    const auth = Buffer.from(`${apiKey}:`).toString('base64')
    const payload = await fetchJson(this.registerCode, url, {
      Accept: 'application/json',
      Authorization: `Basic ${auth}`,
    }, opts)
    if (!isRecord(payload)) throw new RegisterFetchError(this.registerCode, 'invalid_payload')
    const accounts = isRecord(payload.accounts) ? payload.accounts : null
    const nextAccounts = isRecord(accounts?.next_accounts) ? accounts.next_accounts : null
    const confirmation = isRecord(payload.confirmation_statement) ? payload.confirmation_statement : null
    return RegisterSnapshotSchema.parse(stripUndefined({
      legalName: clip(asString(payload.company_name), 240),
      companyStatus: clip(asString(payload.company_status)?.toLowerCase(), 80),
      registeredAddress: clip(formatUkAddress(payload.registered_office_address), 400),
      accountsNextDue: toIsoDate(nextAccounts?.due_on) ?? toIsoDate(accounts?.next_due) ?? undefined,
      confirmationNextDue: toIsoDate(confirmation?.next_due) ?? undefined,
      publishedDate: toIsoDate(payload.date_of_cessation) ?? todayIsoUtc(),
      sourceNote: 'UK Companies House API',
    }))
  }
}

const formatFrOfficers = (dirigeants: unknown): string | undefined => {
  if (!Array.isArray(dirigeants)) return undefined
  const names = dirigeants.slice(0, 3).map(entry => {
    if (!isRecord(entry)) return null
    const direct = asString(entry.nom_complet) ?? asString(entry.denomination)
    if (direct) return direct
    const parts = [asString(entry.prenoms), asString(entry.nom)].filter(Boolean)
    return parts.length > 0 ? parts.join(' ') : null
  }).filter((n): n is string => n !== null)
  return names.length > 0 ? names.join('; ') : undefined
}

const mapFrStatus = (v: unknown): string | undefined => {
  const code = asString(v)?.toUpperCase()
  if (!code) return undefined
  return code === 'A' ? 'active' : code === 'C' ? 'ceased' : code.toLowerCase()
}

export class FrAnnuaireRegisterAdapter implements NationalRegisterAdapter {
  readonly registerCode = 'fr_annuaire_entreprises'
  readonly supportsLiveFetch = true

  async fetchSnapshot(externalCompanyId: string, opts?: RegisterFetchOptions): Promise<RegisterSnapshot> {
    const clean = externalCompanyId.replace(/\s+/g, '')
    const targetSiren = clean.slice(0, 9)
    const url = `https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(clean)}&per_page=10`
    const payload = await fetchJson(this.registerCode, url, { Accept: 'application/json' }, opts)
    const results = isRecord(payload) && Array.isArray(payload.results) ? payload.results : []
    const company = results.find(
      (item): item is JsonRecord =>
        isRecord(item) && String(item.siren ?? '').replace(/\s+/g, '') === targetSiren,
    )
    if (!company) {
      throw new RegisterFetchError(this.registerCode, 'not_found', `${this.registerCode}_company_not_found`, 404)
    }
    const siege = isRecord(company.siege) ? company.siege : null
    return RegisterSnapshotSchema.parse(stripUndefined({
      legalName: clip(asString(company.nom_complet) ?? asString(company.nom_raison_sociale), 240),
      companyStatus: clip(mapFrStatus(company.etat_administratif), 80),
      registeredAddress: clip(asString(siege?.adresse), 400),
      officersSummary: clip(formatFrOfficers(company.dirigeants), 400),
      publishedDate: toIsoDate(company.date_mise_a_jour) ?? todayIsoUtc(),
      sourceNote: 'FR Annuaire des Entreprises open API',
    }))
  }
}

const extractFiBusinessId = (c: JsonRecord): string | null =>
  isRecord(c.businessId) ? asString(c.businessId.value) : asString(c.businessId)

const extractFiName = (c: JsonRecord): string | undefined => {
  if (!Array.isArray(c.names)) return undefined
  const active = c.names.find(e => isRecord(e) && !e.endDate && e.type === '1')
    ?? c.names.find(e => isRecord(e) && !e.endDate)
    ?? c.names[0]
  return isRecord(active) ? (asString(active.name) ?? undefined) : undefined
}

const extractFiAddress = (c: JsonRecord): string | undefined => {
  if (!Array.isArray(c.addresses) || c.addresses.length === 0) return undefined
  const addr = c.addresses.find(e => isRecord(e) && !e.endDate) ?? c.addresses[0]
  if (!isRecord(addr)) return undefined
  const street = [asString(addr.street), asString(addr.buildingNumber)].filter(Boolean).join(' ')
  const city = Array.isArray(addr.postOffices) && isRecord(addr.postOffices[0])
    ? asString(addr.postOffices[0].city)
    : null
  const parts = [street || null, asString(addr.postCode), city].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : undefined
}

const isFiVatEntry = (e: unknown): e is JsonRecord => {
  if (!isRecord(e)) return false
  if (String(e.register ?? '').trim() === '6') return true
  const desc = Array.isArray(e.descriptions)
    ? JSON.stringify(e.descriptions).toLowerCase()
    : (asString(e.description)?.toLowerCase() ?? '')
  return desc.includes('value added tax') || desc.includes('arvonlisävero') || /\b(alv|vat)\b/.test(desc)
}

const extractFiVat = (c: JsonRecord): 'registered' | 'not_registered' | undefined => {
  if (Array.isArray(c.registeredEntries)) {
    const vatEntries = c.registeredEntries.filter(isFiVatEntry)
    if (vatEntries.length > 0) {
      const today = todayIsoUtc()
      const hasActive = vatEntries.some(e => {
        const rawEnd = asString(e.endDate)
        if (!rawEnd) return true
        const isoEnd = toIsoDate(rawEnd)
        return isoEnd !== null && isoEnd > today
      })
      return hasActive ? 'registered' : 'not_registered'
    }
  }
  return typeof c.vatRegistered === 'boolean' ? (c.vatRegistered ? 'registered' : 'not_registered') : undefined
}

const extractFiStatus = (c: JsonRecord): string => {
  const explicit = (asString(c.status) ?? asString(c.tradeRegisterStatus))?.toLowerCase()
  if (explicit) return explicit === 'closed' || explicit === 'dissolved' ? 'ceased' : explicit
  const firstSit = Array.isArray(c.companySituations) ? c.companySituations[0] : null
  const sitType = isRecord(firstSit) ? asString(firstSit.type)?.toLowerCase() : undefined
  if (sitType) return sitType
  return c.endDate ? 'ceased' : 'active'
}

export class FiYtjRegisterAdapter implements NationalRegisterAdapter {
  readonly registerCode = 'fi_prh_ytj'
  readonly supportsLiveFetch = true

  async fetchSnapshot(externalCompanyId: string, opts?: RegisterFetchOptions): Promise<RegisterSnapshot> {
    const id = externalCompanyId.trim()
    const url = `https://avoindata.prh.fi/opendata-ytj-api/v3/companies?businessId=${encodeURIComponent(id)}`
    const payload = await fetchJson(this.registerCode, url, { Accept: 'application/json' }, opts)
    const companies = isRecord(payload) && Array.isArray(payload.companies) ? payload.companies : []
    const company = companies.find((item): item is JsonRecord => isRecord(item) && extractFiBusinessId(item) === id)
    if (!company) {
      throw new RegisterFetchError(this.registerCode, 'not_found', `${this.registerCode}_company_not_found`, 404)
    }
    return RegisterSnapshotSchema.parse(stripUndefined({
      legalName: clip(extractFiName(company), 240),
      companyStatus: clip(extractFiStatus(company), 80),
      registeredAddress: clip(extractFiAddress(company), 400),
      vatStatus: extractFiVat(company),
      publishedDate: toIsoDate(company.lastModified) ?? todayIsoUtc(),
      sourceNote: 'FI PRH/YTJ open data v3 API',
    }))
  }
}

export class NationalRegisterAdapterRegistry {
  private readonly adapters = new Map<string, NationalRegisterAdapter>()
  register(adapter: NationalRegisterAdapter): this { this.adapters.set(adapter.registerCode, adapter); return this }
  override(adapter: NationalRegisterAdapter): this { return this.register(adapter) }
  get(registerCode: string): NationalRegisterAdapter | undefined { return this.adapters.get(registerCode) }
  list(): NationalRegisterAdapter[] { return Array.from(this.adapters.values()) }
  fork(): NationalRegisterAdapterRegistry {
    const copy = new NationalRegisterAdapterRegistry()
    for (const adapter of this.adapters.values()) copy.register(adapter)
    return copy
  }
}

export function createDefaultRegisterAdapterRegistry(): NationalRegisterAdapterRegistry {
  return new NationalRegisterAdapterRegistry()
    .register(new CzAresRegisterAdapter())
    .register(new GbCompaniesHouseRegisterAdapter())
    .register(new FrAnnuaireRegisterAdapter())
    .register(new FiYtjRegisterAdapter())
}

const normDiff = (v: string | null | undefined): string | null => (v?.trim() ? v.trim() : null)

export function classifyRegisterChange(diffs: readonly RegisterDiffEntry[]): RegisterChangeType {
  const fields = new Set(diffs.map(d => d.field))
  if (fields.has('accountsNextDue') || fields.has('confirmationNextDue')) return 'due_date_changed'
  if (fields.has('vatNumber') || fields.has('vatStatus')) return 'vat_status_change'
  if (fields.has('companyStatus')) return 'status_change'
  if (fields.has('officersSummary')) return 'officer_change'
  if (fields.has('legalName') || fields.has('registeredAddress')) return 'profile_update'
  return 'manual_observation'
}

export function diffRegisterSnapshots(
  before: RegisterSnapshot | null,
  after: RegisterSnapshot,
): { diffs: RegisterDiffEntry[]; changeType: RegisterChangeType; summary: string } {
  const diffs: RegisterDiffEntry[] = []
  for (const { key } of DIFF_FIELDS) {
    if (after[key] === undefined) continue
    const prevVal = normDiff(before?.[key])
    const nextVal = normDiff(after[key])
    if (prevVal !== nextVal) diffs.push({ field: key, before: prevVal, after: nextVal })
  }
  const summary = diffs.length === 0
    ? 'No register changes detected.'
    : diffs.map(entry => {
        const label = DIFF_FIELDS.find(f => f.key === entry.field)?.label ?? entry.field
        if (entry.before === null) return `${label} set to ${entry.after}`
        if (entry.after === null) return `${label} cleared (was ${entry.before})`
        return `${label}: ${entry.before} -> ${entry.after}`
      }).join('; ')
  return {
    diffs,
    changeType: classifyRegisterChange(diffs),
    summary: summary.length <= 400 ? summary : `${summary.slice(0, 397)}...`,
  }
}

export function mergeRegisterSnapshots(before: RegisterSnapshot | null, after: RegisterSnapshot): RegisterSnapshot {
  const merged: RegisterSnapshot = { ...(before ?? {}) }
  for (const key of Object.keys(after) as Array<keyof RegisterSnapshot>) {
    if (after[key] !== undefined) merged[key] = after[key]
  }
  return RegisterSnapshotSchema.parse(merged)
}

function safeTimeZone(timeZone?: string | null): string {
  const candidate = timeZone?.trim()
  if (!candidate || candidate.toUpperCase() === 'UTC') return 'UTC'
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate })
    return candidate
  } catch {
    return 'UTC'
  }
}

export function todayIsoInTimezone(now: Date, timeZone?: string | null): string {
  const tz = safeTimeZone(timeZone)
  if (tz === 'UTC') return now.toISOString().slice(0, 10)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)
}

function parseIsoUtcMs(isoDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : Number.NaN
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date)
  const map: Record<string, number> = {}
  for (const p of parts) if (p.type !== 'literal') map[p.type] = Number(p.value)
  const asUtc = Date.UTC(
    map.year ?? 1970, (map.month ?? 1) - 1, map.day ?? 1, map.hour ?? 0, map.minute ?? 0, map.second ?? 0,
  )
  return asUtc - Math.floor(date.getTime() / 1000) * 1000
}

function resolveLocalHourUtc(dayMsUtc: number, hour: number, timeZone?: string | null): number {
  const tz = safeTimeZone(timeZone)
  const baseMs = dayMsUtc + hour * 3_600_000
  if (tz === 'UTC') return baseMs
  const offset1 = getTimeZoneOffsetMs(new Date(baseMs), tz)
  const offset2 = getTimeZoneOffsetMs(new Date(baseMs - offset1), tz)
  return baseMs - offset2
}

export const computeDaysRemaining = (dueDateIso: string, asOfDateIso: string): number =>
  Math.round((parseIsoUtcMs(dueDateIso) - parseIsoUtcMs(asOfDateIso)) / MS_PER_DAY)

export function deriveObligationStatus(
  storedStatus: string,
  dueDateIso: string,
  asOfDateIso: string,
): ComplianceObligationStatus {
  if (storedStatus === 'submitted' || storedStatus === 'dismissed') return storedStatus
  const daysRemaining = computeDaysRemaining(dueDateIso, asOfDateIso)
  return daysRemaining < 0 ? 'overdue' : daysRemaining <= 30 ? 'due_soon' : 'upcoming'
}

export function normalizeReminderDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...DEFAULT_REMINDER_DAYS]
  const unique = new Set<number>()
  for (const item of raw) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 365) unique.add(item)
  }
  return Array.from(unique).sort((a, b) => b - a)
}

export function computeNextReminderAt(
  dueDateIso: string,
  reminderDaysBefore: readonly number[],
  now: Date,
  timeZone?: string | null,
): Date | null {
  const dueMs = parseIsoUtcMs(dueDateIso)
  if (!Number.isFinite(dueMs)) return null
  for (const days of normalizeReminderDays(reminderDaysBefore)) {
    const candidateMs = resolveLocalHourUtc(dueMs - days * MS_PER_DAY, 9, timeZone)
    if (candidateMs > now.getTime()) return new Date(candidateMs)
  }
  return null
}
