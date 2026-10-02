// Marketing copy only: neither nationality nor an authorization decision.
const euCountries = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU',
  'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
])

export const homepageRegionForIp = async (ip: string): Promise<'eu' | 'world'> => {
  // The pinned package includes its database; lookups never send IPs off-server.
  const { default: geoip } = await import('geoip-country')
  const country = geoip.lookup(ip)?.country
  return country && euCountries.has(country) ? 'eu' : 'world'
}
