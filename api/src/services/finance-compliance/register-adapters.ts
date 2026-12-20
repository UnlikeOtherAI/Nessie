import { safeFetch } from '@nessie/runtime'
import { RegisterSnapshotSchema, type RegisterSnapshot } from '@nessie/schemas/finance-compliance'

export type RegisterFetchFn = typeof safeFetch

export interface RegisterFetchOptions {
  fetchFn?: RegisterFetchFn
  apiKey?: string
}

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
  ) {
    super(message ?? `${registerCode}_${code}`)
  }
}

type JsonRecord = Record<string, unknown>

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asString = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

const toIsoDate = (value: unknown): string | null => {
  const raw = asString(value)
  if (!raw) return null
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw)
  return match ? match[1]! : null
}

const todayIsoDate = (): string => new Date().toISOString().slice(0, 10)

const clip = (value: string | null, max: number): string | null => {
  if (!value) return null
  return value.length <= max ? value : value.slice(0, max)
}

async function fetchJson(
  registerCode: string,
  url: string,
  headers: Record<string, string>,
  opts?: RegisterFetchOptions,
): Promise<unknown> {
  const fetchFn = opts?.fetchFn ?? safeFetch
  const response = await fetchFn(url, { method: 'GET', headers })
  if (response.status === 404) {
    throw new RegisterFetchError(registerCode, 'not_found', `${registerCode}_company_not_found`, 404)
  }
  if (!response.ok) {
    throw new RegisterFetchError(
      registerCode,
      'http_error',
      `${registerCode}_http_${response.status}`,
      response.status,
    )
  }
  try {
    return await response.json()
  } catch {
    throw new RegisterFetchError(registerCode, 'invalid_payload', `${registerCode}_invalid_json`)
  }
}

function mapCzVatStatus(value: unknown): string | null {
  const raw = asString(value)?.toUpperCase()
  if (!raw) return null
  if (raw === 'AKTIVNI') return 'registered'
  if (raw === 'NEEXISTUJICI') return 'not_registered'
  return raw.toLowerCase()
}

export class CzAresRegisterAdapter implements NationalRegisterAdapter {
  readonly registerCode = 'cz_ares'
  readonly supportsLiveFetch = true

  async fetchSnapshot(externalCompanyId: string, opts?: RegisterFetchOptions): Promise<RegisterSnapshot> {
    const ico = externalCompanyId.trim()
    const base = 'https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty'
    const url = `${base}/${encodeURIComponent(ico)}`
    const payload = await fetchJson(this.registerCode, url, { Accept: 'application/json' }, opts)
    if (!isRecord(payload)) {
      throw new RegisterFetchError(this.registerCode, 'invalid_payload')
    }
    const sidlo = isRecord(payload.sidlo) ? payload.sidlo : null
    const reg = isRecord(payload.seznamRegistraci) ? payload.seznamRegistraci : null
    return RegisterSnapshotSchema.parse({
      legalName: clip(asString(payload.obchodniJmeno), 240),
      companyStatus: clip(asString(reg?.stavZdrojeVr)?.toLowerCase() ?? null, 80),
      registeredAddress: clip(asString(sidlo?.textovaAdresa), 400),
      vatNumber: clip(asString(payload.dic), 80),
      vatStatus: clip(mapCzVatStatus(reg?.stavZdrojeDph), 80),
      publishedDate: toIsoDate(payload.datumAktualizace) ?? todayIsoDate(),
      sourceNote: 'CZ ARES public open API',
    })
  }
}

function formatUkAddress(address: unknown): string | null {
  if (!isRecord(address)) return null
  const parts = [
    address.address_line_1,
    address.address_line_2,
    address.locality,
    address.region,
    address.postal_code,
    address.country,
  ]
    .map(asString)
    .filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(', ') : null
}

export class GbCompaniesHouseRegisterAdapter implements NationalRegisterAdapter {
  readonly registerCode = 'gb_companies_house'
  readonly supportsLiveFetch = true

  async fetchSnapshot(externalCompanyId: string, opts?: RegisterFetchOptions): Promise<RegisterSnapshot> {
    const apiKey = (opts?.apiKey ?? process.env.COMPANIES_HOUSE_API_KEY ?? '').trim()
    if (!apiKey) {
      throw new Error('companies_house_api_key_missing')
    }
    const num = externalCompanyId.trim()
    const url = `https://api.company-information.service.gov.uk/company/${encodeURIComponent(num)}`
    const auth = Buffer.from(`${apiKey}:`).toString('base64')
    const payload = await fetchJson(
      this.registerCode,
      url,
      { Accept: 'application/json', Authorization: `Basic ${auth}` },
      opts,
    )
    if (!isRecord(payload)) {
      throw new RegisterFetchError(this.registerCode, 'invalid_payload')
    }
    const accounts = isRecord(payload.accounts) ? payload.accounts : null
    const confirmation = isRecord(payload.confirmation_statement) ? payload.confirmation_statement : null
    return RegisterSnapshotSchema.parse({
      legalName: clip(asString(payload.company_name), 240),
      companyStatus: clip(asString(payload.company_status), 80),
      registeredAddress: clip(formatUkAddress(payload.registered_office_address), 400),
      accountsNextDue: toIsoDate(accounts?.next_due),
      confirmationNextDue: toIsoDate(confirmation?.next_due),
      publishedDate: toIsoDate(payload.date_of_cessation) ?? todayIsoDate(),
      sourceNote: 'UK Companies House API',
    })
  }
}

function formatFrOfficers(dirigeants: unknown): string | null {
  if (!Array.isArray(dirigeants)) return null
  const names = dirigeants
    .slice(0, 3)
    .map(entry => {
      if (!isRecord(entry)) return null
      const full = asString(entry.nom_complet)
      if (full) return full
      const denomination = asString(entry.denomination)
      if (denomination) return denomination
      const parts = [asString(entry.prenoms), asString(entry.nom)].filter(Boolean)
      return parts.length > 0 ? parts.join(' ') : null
    })
    .filter((name): name is string => name !== null)
  return names.length > 0 ? names.join('; ') : null
}

function mapFrStatus(value: unknown): string | null {
  const code = asString(value)?.toUpperCase()
  if (code === 'A') return 'active'
  if (code === 'C') return 'closed'
  return asString(value)?.toLowerCase() ?? null
}

export class FrAnnuaireRegisterAdapter implements NationalRegisterAdapter {
  readonly registerCode = 'fr_annuaire_entreprises'
  readonly supportsLiveFetch = true

  async fetchSnapshot(externalCompanyId: string, opts?: RegisterFetchOptions): Promise<RegisterSnapshot> {
    const siren = externalCompanyId.trim()
    const url = `https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(siren)}&per_page=1`
    const payload = await fetchJson(this.registerCode, url, { Accept: 'application/json' }, opts)
    if (!isRecord(payload) || !Array.isArray(payload.results) || payload.results.length === 0) {
      throw new RegisterFetchError(this.registerCode, 'not_found', `${this.registerCode}_company_not_found`, 404)
    }
    const company = payload.results[0]
    if (!isRecord(company)) {
      throw new RegisterFetchError(this.registerCode, 'invalid_payload')
    }
    const siege = isRecord(company.siege) ? company.siege : null
    return RegisterSnapshotSchema.parse({
      legalName: clip(asString(company.nom_complet), 240),
      companyStatus: clip(mapFrStatus(company.etat_administratif), 80),
      registeredAddress: clip(asString(siege?.adresse), 400),
      officersSummary: clip(formatFrOfficers(company.dirigeants), 400),
      publishedDate: toIsoDate(company.date_mise_a_jour) ?? todayIsoDate(),
      sourceNote: 'FR Annuaire des Entreprises open API',
    })
  }
}

function extractFiName(company: JsonRecord): string | null {
  if (!Array.isArray(company.names)) return null
  const active = company.names.find(entry => isRecord(entry) && !entry.endDate && entry.type === '1')
    ?? company.names.find(entry => isRecord(entry) && !entry.endDate)
    ?? company.names[0]
  return isRecord(active) ? asString(active.name) : null
}

function extractFiAddress(company: JsonRecord): string | null {
  if (!Array.isArray(company.addresses) || company.addresses.length === 0) return null
  const addr = company.addresses.find(entry => isRecord(entry) && !entry.endDate) ?? company.addresses[0]
  if (!isRecord(addr)) return null
  const street = [asString(addr.street), asString(addr.buildingNumber)].filter(Boolean).join(' ')
  const city = Array.isArray(addr.postOffices) && isRecord(addr.postOffices[0])
    ? asString(addr.postOffices[0].city)
    : null
  const parts = [street || null, asString(addr.postCode), city].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : null
}

function extractFiVatStatus(company: JsonRecord): string | null {
  if (Array.isArray(company.registeredEntries)) {
    const vatEntry = company.registeredEntries.find(entry => {
      if (!isRecord(entry)) return false
      const reg = asString(entry.register)
      const desc = Array.isArray(entry.descriptions) ? JSON.stringify(entry.descriptions).toLowerCase() : ''
      return reg === '6' || desc.includes('value added tax') || desc.includes('arvonlisävero')
    })
    if (isRecord(vatEntry)) {
      return vatEntry.endDate ? 'not_registered' : 'registered'
    }
  }
  if (typeof company.vatRegistered === 'boolean') {
    return company.vatRegistered ? 'registered' : 'not_registered'
  }
  return null
}

function extractFiStatus(company: JsonRecord): string | null {
  const explicit = asString(company.status) ?? asString(company.tradeRegisterStatus)
  if (explicit) return explicit.toLowerCase()
  if (Array.isArray(company.companySituations) && company.companySituations.length > 0) {
    const first = company.companySituations[0]
    if (isRecord(first)) {
      const type = asString(first.type)
      if (type) return type.toLowerCase()
    }
  }
  return company.endDate ? 'closed' : 'active'
}

export class FiYtjRegisterAdapter implements NationalRegisterAdapter {
  readonly registerCode = 'fi_prh_ytj'
  readonly supportsLiveFetch = true

  async fetchSnapshot(externalCompanyId: string, opts?: RegisterFetchOptions): Promise<RegisterSnapshot> {
    const id = externalCompanyId.trim()
    const url = `https://avoindata.prh.fi/opendata-ytj-api/v3/companies?businessId=${encodeURIComponent(id)}`
    const payload = await fetchJson(this.registerCode, url, { Accept: 'application/json' }, opts)
    if (!isRecord(payload) || !Array.isArray(payload.companies) || payload.companies.length === 0) {
      throw new RegisterFetchError(this.registerCode, 'not_found', `${this.registerCode}_company_not_found`, 404)
    }
    const company = payload.companies[0]
    if (!isRecord(company)) {
      throw new RegisterFetchError(this.registerCode, 'invalid_payload')
    }
    return RegisterSnapshotSchema.parse({
      legalName: clip(extractFiName(company), 240),
      companyStatus: clip(extractFiStatus(company), 80),
      registeredAddress: clip(extractFiAddress(company), 400),
      vatStatus: clip(extractFiVatStatus(company), 80),
      publishedDate: toIsoDate(company.lastModified) ?? todayIsoDate(),
      sourceNote: 'FI PRH/YTJ open data v3 API',
    })
  }
}

export class NationalRegisterAdapterRegistry {
  private readonly adapters = new Map<string, NationalRegisterAdapter>()

  register(adapter: NationalRegisterAdapter): this {
    this.adapters.set(adapter.registerCode, adapter)
    return this
  }

  override(adapter: NationalRegisterAdapter): this {
    this.adapters.set(adapter.registerCode, adapter)
    return this
  }

  get(registerCode: string): NationalRegisterAdapter | undefined {
    return this.adapters.get(registerCode)
  }

  list(): NationalRegisterAdapter[] {
    return Array.from(this.adapters.values())
  }

  fork(): NationalRegisterAdapterRegistry {
    const copy = new NationalRegisterAdapterRegistry()
    for (const adapter of this.adapters.values()) {
      copy.register(adapter)
    }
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
