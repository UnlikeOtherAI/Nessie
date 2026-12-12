import { visitorCountry } from './visitor-country.js'

// Marketing copy only: neither nationality nor an authorization decision.
const euCountries = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU',
  'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
])

export type HomepageRegion = { region: 'eu' | 'world'; country: string | null }

/** The landing page's EU headline and its language offer both read this one lookup. */
export const homepageRegionForIp = async (ip: string): Promise<HomepageRegion> => {
  const country = await visitorCountry(ip)
  return { region: country && euCountries.has(country) ? 'eu' : 'world', country }
}
