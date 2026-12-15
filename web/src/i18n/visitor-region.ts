// Where the visitor's address is, read once per page load and shared by the
// EU headline, the hosting-region badge and the automatic language selection.
// The API answers from a GeoIP database it bundles, so the address never
// leaves Nessie's server; nothing here is stored or treated as anything more
// than a guess.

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

/**
 * `pnpm dev` has no API beside it, so there the address can stand in for the
 * API's answer: `?region=eu`, `?country=GB`, or both. Never read in a build.
 */
const devAnswer = (): VisitorRegion | null => {
  const query = new URLSearchParams(window.location.search)
  if (!query.has('region') && !query.has('country')) return null
  return parse({ data: { country: query.get('country')?.toUpperCase(), region: query.get('region') } })
}

const lookup = async (apiOrigin: string): Promise<VisitorRegion> => {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(new URL('/api/v1/identity/homepage-region', apiOrigin), {
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
    })
    return response.ok ? parse(await response.json()) : unknown
  } catch {
    return unknown
  } finally {
    window.clearTimeout(timer)
  }
}

/** Resolves to "unknown" rather than failing: a page never waits on, or breaks over, this lookup. */
export const visitorRegion = (apiOrigin: string): Promise<VisitorRegion> => {
  if (!pending) {
    const stoodIn = import.meta.env.DEV ? devAnswer() : null
    pending = stoodIn ? Promise.resolve(stoodIn) : lookup(apiOrigin)
  }
  return pending
}
