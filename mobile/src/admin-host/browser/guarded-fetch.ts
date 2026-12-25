/**
 * The bearer opens the API and must never reach another server. Expo follows a redirect with the headers the
 * system gives it (iOS) or OkHttp's own rule (Android), so this follows redirects itself and decides per hop.
 * The API answers a large download with a redirect to a signed address on the object store.
 */
export type GuardedInit = {
  body: BodyInit | null
  headers: Headers
  method: string | undefined
  redirect: RequestRedirect | undefined
  signal: AbortSignal | undefined
}
type HopInit = GuardedInit & { credentials: 'omit'; redirect: 'manual' }
export type Transport = (url: string, init: HopInit) => Promise<Response>
/** `carried` is true when the server that gave the answer had been sent the bearer. */
export type GuardedResponse = { carried: boolean; response: Response }

const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
const MOST_REDIRECTS = 20

/** An origin is the scheme, the host and the port, so `http` or another port of the same host is not the API. */
export const isApiAddress = (url: string, apiOrigin: string): boolean => new URL(url).origin === apiOrigin

// The messages name no address: a signed one is a credential too.
const nextAddress = (response: Response, from: string): string | null => {
  const location = REDIRECTS.has(response.status) ? response.headers.get('location') : null
  if (!location) return null
  const next = new URL(location, from)
  if (next.protocol !== 'https:' && next.protocol !== 'http:') throw new TypeError('A redirect left the web')
  return next.href
}

/** What the fetch standard turns into a GET without its body. */
const becomesGet = (status: number, method: string): boolean =>
  (status === 303 && method !== 'GET' && method !== 'HEAD')
  || ((status === 301 || status === 302) && method === 'POST')

export async function guardedFetch(
  transport: Transport, apiOrigin: string, address: string, init: GuardedInit,
): Promise<GuardedResponse> {
  const headers = new Headers(init.headers)
  let { body, method } = init
  let url = address
  for (let followed = 0; ; followed++) {
    // Once removed it stays removed, also when a later redirect leads back.
    if (!isApiAddress(url, apiOrigin)) headers.delete('authorization')
    const response = await transport(url, {
      body, headers, method, signal: init.signal,
      // The app has no session cookie, and a request must not carry one a sign-in page left behind.
      credentials: 'omit',
      redirect: 'manual',
    })
    const next = init.redirect === 'manual' ? null : nextAddress(response, url)
    if (!next) {
      if (followed) Object.defineProperty(response, 'redirected', { value: true })
      return { carried: headers.has('authorization'), response }
    }
    if (init.redirect === 'error') throw new TypeError('The server redirected a request that allows none')
    if (followed === MOST_REDIRECTS) throw new TypeError('The server redirected too many times')
    // An unread body keeps its connection.
    await response.arrayBuffer()
    if (becomesGet(response.status, (method ?? 'GET').toUpperCase())) {
      method = 'GET'
      body = null
      for (const name of ['content-type', 'content-length', 'content-encoding', 'content-language']) {
        headers.delete(name)
      }
    }
    url = next
  }
}
