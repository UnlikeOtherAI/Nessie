/**
 * The country a request comes from, by its address: the pinned `geoip-country` package bundles its GeoLite2
 * database, so a lookup never sends the address off the server. `ip` is Fastify's `request.ip`, which follows the
 * configured trusted-proxy policy; caller-supplied country headers are never read. Where somebody is, not who
 * they are (a VPN moves it), so it only ever prefills a choice and is never stored or used to authorize.
 */
export const visitorCountry = async (ip: string): Promise<string | null> => {
  const { default: geoip } = await import('geoip-country')
  return geoip.lookup(ip)?.country ?? null
}
