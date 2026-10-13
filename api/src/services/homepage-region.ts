import { visitorCountry } from './visitor-country.js'

// Marketing copy only: neither nationality nor an authorization decision.
const euCountries = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU',
  'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
])

export const homepageRegionForIp = async (ip: string): Promise<'eu' | 'world'> => {
  const country = await visitorCountry(ip)
  return country && euCountries.has(country) ? 'eu' : 'world'
}
