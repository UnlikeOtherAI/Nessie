import type { BillingRegionV1, BillingRegionViewV1 } from '@unlikeotherai/billing-statement-protocol'

// The European Union, the other EEA members and Switzerland: UOA's own set (suggestedBillingRegion), so a region
// Nessie prefills is the one UOA would suggest for the same country.
const EUROPE = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE',
  'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'CH'])

/** The region a country is billed in: GB is the UK, Europe is Europe, and anything else, unknown included, the US. */
export const billingRegionForCountry = (country: string | null | undefined): BillingRegionV1 => {
  const code = country?.trim().toUpperCase()
  if (code === 'GB') return 'UK'
  return code && EUROPE.has(code) ? 'EUROPE' : 'US'
}

// The IANA zones of the UK and of every European country, by the country they are in (the tz database's
// zone.tab). A zone outside this table is somewhere else, which bills as the US.
const ZONE_COUNTRIES: Readonly<Record<string, string>> = {
  'Europe/London': 'GB', 'Europe/Belfast': 'GB',
  'Europe/Vienna': 'AT', 'Europe/Brussels': 'BE', 'Europe/Sofia': 'BG', 'Europe/Zagreb': 'HR',
  'Asia/Nicosia': 'CY', 'Asia/Famagusta': 'CY', 'Europe/Nicosia': 'CY', 'Europe/Prague': 'CZ',
  'Europe/Copenhagen': 'DK', 'Europe/Tallinn': 'EE', 'Europe/Helsinki': 'FI', 'Europe/Mariehamn': 'FI',
  'Europe/Paris': 'FR', 'Europe/Berlin': 'DE', 'Europe/Busingen': 'DE', 'Europe/Athens': 'GR',
  'Europe/Budapest': 'HU', 'Europe/Dublin': 'IE', 'Europe/Rome': 'IT', 'Europe/Riga': 'LV', 'Europe/Vilnius': 'LT',
  'Europe/Luxembourg': 'LU', 'Europe/Malta': 'MT', 'Europe/Amsterdam': 'NL', 'Europe/Warsaw': 'PL',
  'Europe/Lisbon': 'PT', 'Atlantic/Madeira': 'PT', 'Atlantic/Azores': 'PT', 'Europe/Bucharest': 'RO',
  'Europe/Bratislava': 'SK', 'Europe/Ljubljana': 'SI', 'Europe/Madrid': 'ES', 'Africa/Ceuta': 'ES',
  'Atlantic/Canary': 'ES', 'Europe/Stockholm': 'SE', 'Atlantic/Reykjavik': 'IS', 'Europe/Vaduz': 'LI',
  'Europe/Oslo': 'NO', 'Europe/Zurich': 'CH',
}

/**
 * Where the browser says it is: the country of its IANA time zone, else the region of its language tag. A zone
 * outside the table answers ZZ, the unknown region, which bills as the US; a zone of no place (UTC, Etc/…, which
 * privacy-minded browsers report) says nothing, so the language decides.
 */
export const browserCountry = ({ timeZone, language }: { timeZone?: string; language?: string }): string | null => {
  if (timeZone?.includes('/') && !timeZone.startsWith('Etc/')) return ZONE_COUNTRIES[timeZone] ?? 'ZZ'
  if (!language) return null
  try {
    return new Intl.Locale(language).maximize().region ?? null
  } catch {
    return null
  }
}

/** What this browser reports, read once where it is asked for. */
export const currentBrowserSignals = (): { timeZone?: string; language?: string } => {
  try {
    return { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, language: navigator.language }
  } catch {
    return {}
  }
}

/**
 * The region to prefill, the first answer winning: UOA's suggestion when it comes from the organisation's billing
 * country (`suggested_from`, region protocol 1.1.0), whatever region it names; then the country the API saw the
 * request come from; then the browser's own. A suggestion with no source is UOA's US default, which says nothing.
 */
export const detectBillingRegion = ({ suggested, detectedCountry, browser }: {
  /** UOA's suggestion, for an organisation that exists. */
  suggested?: Pick<BillingRegionViewV1, 'suggested_region' | 'suggested_from'>
  /** `detectedCountry` from `/api/auth/me`. */
  detectedCountry?: string | null
  browser: { timeZone?: string; language?: string }
}): BillingRegionV1 => {
  if (suggested?.suggested_from === 'billing_country') return suggested.suggested_region
  return billingRegionForCountry(detectedCountry ?? browserCountry(browser))
}
