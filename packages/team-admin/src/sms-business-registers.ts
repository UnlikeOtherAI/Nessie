import { z } from 'zod'
import type { SmsRegisterMatch } from '@nessie/schemas'
import type { SmsProviderTransport } from './sms-provider-request.js'

export type SmsBusinessRegisters = {
  /** A match, or null for no match, an unsupported country, an unset key or any failure: the caller stays quiet. */
  lookup: (country: string, registrationNumber: string) => Promise<SmsRegisterMatch | null>
}
type Adapter = (number: string, fetchImpl: SmsProviderTransport) => Promise<SmsRegisterMatch | null>

const read = async (fetchImpl: SmsProviderTransport, url: string, headers: Record<string, string>) => {
  // A register answers in place; a redirect is not an answer and is never followed with the key.
  const response = await fetchImpl(url, { headers: { Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(8_000) }, { redirectPolicy: 'none' })
  return response.ok ? response.json() as Promise<unknown> : null
}

// Czechia: ARES (Ministry of Finance), public, no key. The IČO is eight digits, zero-padded.
const text = z.string().optional(), count = z.number().optional()
const AresSubject = z.object({ ico: z.string(), obchodniJmeno: z.string().min(1), datumZaniku: text,
  sidlo: z.object({ nazevUlice: text, nazevCastiObce: text, cisloDomovni: count, cisloOrientacni: count,
    cisloOrientacniPismeno: text, nazevObce: text, nazevKraje: text, psc: count, kodStatu: text }).optional() })
const ares: Adapter = async (number, fetchImpl) => {
  const digits = number.replace(/\s/gu, '')
  if (!/^\d{1,8}$/u.test(digits)) return null
  const ico = digits.padStart(8, '0')
  const parsed = AresSubject.safeParse(await read(fetchImpl,
    `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/${ico}`, {}))
  if (!parsed.success || parsed.data.ico !== ico || parsed.data.datumZaniku) return null
  const seat = parsed.data.sidlo ?? {}
  // "Letenská 525/15": the house number, then the street number and its letter.
  const orientation = seat.cisloOrientacni ? `${seat.cisloOrientacni}${seat.cisloOrientacniPismeno ?? ''}` : undefined
  const house = [seat.cisloDomovni, orientation].filter((part) => part !== undefined).join('/')
  const psc = seat.psc ? String(seat.psc).padStart(5, '0') : ''
  return { legalName: parsed.data.obchodniJmeno, registrationNumber: ico, address: {
    street: [seat.nazevUlice ?? seat.nazevCastiObce, house].filter(Boolean).join(' '),
    city: seat.nazevObce ?? '', region: seat.nazevKraje ?? '',
    postalCode: psc ? `${psc.slice(0, 3)} ${psc.slice(3)}` : '', country: seat.kodStatu ?? 'CZ' } }
}

// United Kingdom: Companies House, an API key as the Basic username with an empty password.
const ChCompany = z.object({ company_name: z.string().min(1), company_number: z.string(), company_status: z.string(),
  registered_office_address: z.object({ premises: z.string().optional(), address_line_1: z.string().optional(),
    address_line_2: z.string().optional(), locality: z.string().optional(), region: z.string().optional(),
    postal_code: z.string().optional() })
    .optional() })
const companiesHouse = (key: string): Adapter => async (number, fetchImpl) => {
  const companyNumber = number.replace(/\s/gu, '').toUpperCase()
  if (!/^[A-Z0-9]{1,8}$/u.test(companyNumber)) return null
  const padded = /^\d+$/u.test(companyNumber) ? companyNumber.padStart(8, '0') : companyNumber
  const parsed = ChCompany.safeParse(await read(fetchImpl,
    `https://api.company-information.service.gov.uk/company/${encodeURIComponent(padded)}`,
    { Authorization: 'Basic ' + Buffer.from(`${key}:`).toString('base64') }))
  if (!parsed.success || parsed.data.company_number !== padded || parsed.data.company_status !== 'active') return null
  const office = parsed.data.registered_office_address ?? {}
  return { legalName: parsed.data.company_name, registrationNumber: padded, address: {
    street: [office.premises, office.address_line_1, office.address_line_2].filter(Boolean).join(', '),
    city: office.locality ?? '', region: office.region ?? '', postalCode: office.postal_code ?? '', country: 'GB' } }
}

/**
 * One adapter per country with an official register Nessie reads (ARES for CZ, Companies House for GB). A
 * country without one, or a register whose key is not set here, has no adapter: nothing is looked up.
 */
export const smsBusinessRegisters = (input: {
  fetchImpl: SmsProviderTransport; companiesHouseApiKey?: string | undefined
}): SmsBusinessRegisters => {
  const adapters: Record<string, Adapter> = { CZ: ares,
    ...(input.companiesHouseApiKey?.trim() ? { GB: companiesHouse(input.companiesHouseApiKey.trim()) } : {}) }
  return {
    lookup: async (country, registrationNumber) => {
      const adapter = Object.hasOwn(adapters, country) ? adapters[country] : undefined
      if (!adapter || !registrationNumber.trim()) return null
      try { return await adapter(registrationNumber.trim(), input.fetchImpl) } catch { return null }
    },
  }
}
