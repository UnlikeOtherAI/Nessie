// Where the visitor's address is, read once per page load and shared by the
// EU headline and the automatic language selection. The API answers from a GeoIP database
// it bundles, so the address never leaves Nessie's server; nothing here is
// stored or treated as anything more than a guess.

export type VisitorRegion = { country: string | null; region: 'eu' | 'world' }

const unknown: VisitorRegion = { country: null, region: 'world' }

let pending: Promise<VisitorRegion> | null = null

const parse = (body: unknown): VisitorRegion => {
  if (!body || typeof body !== 'object' || !('data' in body)) return unknown
  const data = body.data
  if (!data || typeof data !== 'object') return unknown
  const region = 'region' in data && data.region === 'eu' ? 'eu' : 'world'
  const country = 'country' in data && typeof data.country === 'string' && /^[A-Z]{2}$/.test(data.country)
    ? data.country
    : null
  return { country, region }
}

/** Resolves to "unknown" rather than failing: a page never waits on, or breaks over, this lookup. */
export const visitorRegion = (apiOrigin: string): Promise<VisitorRegion> => {
  pending ??= (async () => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 5000)
    try {
      const response = await fetch(new URL('/api/homepage-region', apiOrigin), {
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
      })
      return response.ok ? parse(await response.json()) : unknown
    } catch {
      return unknown
    } finally {
      window.clearTimeout(timer)
    }
  })()
  return pending
}
