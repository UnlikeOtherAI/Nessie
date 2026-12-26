import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import {
  isCredentialHeaderName,
  normalizeFetchHeaders,
  planRedirect,
  resolveRedirectPolicy,
} from '@nessie/executor-support/redirect-policy'
import {
  createPinnedFetchAgent as upstreamCreatePinnedFetchAgent,
  pinnedConnect as upstreamPinnedConnect,
  pinnedFetch as upstreamPinnedFetch,
  UrlSafetyError,
  type AssertSafeUrlOptions,
  type DispatcherTimeouts,
  type PinnedConnectOptions,
  type PinnedFetch,
  type PinnedSocketConnector,
  type RedirectPolicy,
  type ResolveHost,
  type SafeFetchOptions,
  type SafeUrlResolution,
} from '@nessie/executor-support/url-safety'

import { recordOutboundCall } from './request-timing.js'
import { isBlockedIpAddress, validateStrictPublicHostname } from './url-safety-ip.js'

export {
  UrlSafetyError,
  type AssertSafeUrlOptions,
  type DispatcherTimeouts,
  type PinnedConnectOptions,
  type PinnedFetch,
  type PinnedSocketConnector,
  type RedirectPolicy,
  type ResolveHost,
  type SafeFetchOptions,
  type SafeUrlResolution,
}

const defaultResolveHost: ResolveHost = async (hostname) => {
  const addresses = await lookup(hostname, { all: true, verbatim: true })
  return addresses.map((entry) => entry.address)
}

export const validatePublicHostname = (rawHostname: string): string =>
  validateStrictPublicHostname(rawHostname)

export const resolveVettedAddresses = async (
  rawHostname: string,
  options?: AssertSafeUrlOptions,
): Promise<string[]> => {
  const hostname = validateStrictPublicHostname(rawHostname)
  if (isIP(hostname) !== 0) {
    return [hostname]
  }
  const resolveHost = options?.resolveHost ?? defaultResolveHost
  let addresses: string[]
  try {
    addresses = await resolveHost(hostname)
  } catch {
    throw new UrlSafetyError('Unable to resolve outbound URL host.')
  }
  if (addresses.length === 0 || addresses.some((address) => isBlockedIpAddress(address))) {
    throw new UrlSafetyError('Private or local network URLs are not allowed.')
  }
  return addresses
}

const resolveAndValidate = async (
  rawUrl: string | URL,
  options?: AssertSafeUrlOptions,
): Promise<SafeUrlResolution> => {
  const url = typeof rawUrl === 'string' ? new URL(rawUrl) : rawUrl
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UrlSafetyError(`Unsupported URL scheme: ${url.protocol}`)
  }
  if (url.username || url.password) {
    throw new UrlSafetyError('Authenticated URLs are not allowed.')
  }
  return { addresses: await resolveVettedAddresses(url.hostname, options), url }
}

export const assertSafeUrl = async (
  rawUrl: string | URL,
  options?: AssertSafeUrlOptions,
): Promise<URL> => (await resolveAndValidate(rawUrl, options)).url

export const assertSafeUrlPinned = resolveAndValidate

export const createPinnedFetchAgent = (
  addresses: string[],
  timeouts?: DispatcherTimeouts,
) => {
  const vetted = addresses.filter((address) => !isBlockedIpAddress(address))
  return upstreamCreatePinnedFetchAgent(vetted, timeouts)
}

const strictResolverOptions = <T extends AssertSafeUrlOptions | undefined>(
  options: T,
  preVetted?: { hostname: string; addresses: string[] },
): T => ({
  ...(options ?? {}),
  resolveHost: async (hostname: string) => {
    const normalized = validateStrictPublicHostname(hostname)
    if (preVetted && normalized === preVetted.hostname) {
      return preVetted.addresses
    }
    return resolveVettedAddresses(normalized, options)
  },
} as T)

export const pinnedFetch = async (
  rawUrl: string | URL | Request,
  init?: RequestInit,
  options?: SafeFetchOptions,
): Promise<Response> => {
  const targetUrl = rawUrl instanceof Request ? rawUrl.url : rawUrl
  const { addresses, url } = await resolveAndValidate(targetUrl, options)
  const hostname = validateStrictPublicHostname(url.hostname)
  return upstreamPinnedFetch(
    rawUrl,
    init,
    strictResolverOptions(options, { hostname, addresses }),
  )
}

export const pinnedConnect = async (
  rawUrl: string | URL,
  options?: PinnedConnectOptions,
) => {
  const { addresses, url } = await resolveAndValidate(rawUrl, options)
  const hostname = validateStrictPublicHostname(url.hostname)
  return upstreamPinnedConnect(
    url,
    strictResolverOptions(options, { hostname, addresses }),
  )
}

/**
 * Keep server request timing and strict 128-bit IPv6/FQDN vetting around the
 * shared executor transport, re-validating every redirect hop before dialing.
 */
export const safeFetch = async (
  rawUrl: string | URL | Request,
  init?: RequestInit,
  options?: SafeFetchOptions,
): Promise<Response> => {
  const started = performance.now()
  let response: Response | undefined
  try {
    const headers = normalizeFetchHeaders(rawUrl, init)
    const credentialsPresent =
      options?.credentialsPresent === true
      || [...headers.keys()].some((name) => isCredentialHeaderName(name))
    const policy = resolveRedirectPolicy(options, headers)
    const maxRedirects = options?.maxRedirects ?? 3

    let hopState: {
      body?: RequestInit['body']
      headers: ReadonlyMap<string, string>
      method?: string
      url: URL
    } = {
      body: init?.body,
      headers,
      method: init?.method ?? (rawUrl instanceof Request ? rawUrl.method : undefined),
      url: new URL(rawUrl instanceof Request ? rawUrl.url : rawUrl),
    }

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const { addresses, url } = await resolveAndValidate(hopState.url, options)
      const hostname = validateStrictPublicHostname(url.hostname)
      const hopInit: RequestInit = {
        ...init,
        body: hopState.body,
        headers: [...hopState.headers],
        method: hopState.method,
      }
      const hopResponse = await upstreamPinnedFetch(
        url,
        hopInit,
        strictResolverOptions(options, { hostname, addresses }),
      )
      if (hopResponse.status >= 300 && hopResponse.status < 400) {
        const location = hopResponse.headers.get('location')
        if (location) await hopResponse.body?.cancel().catch(() => undefined)
        const decision = planRedirect({
          body: hopState.body,
          credentialsPresent,
          headers: hopState.headers,
          location,
          method: hopState.method,
          policy,
          status: hopResponse.status,
          url: location ? new URL(location, url) : url,
          viaUrl: url,
        })
        if (decision.type === 'follow') {
          hopState = decision.hop
          continue
        }
      }
      response = hopResponse
      return hopResponse
    }
    throw new UrlSafetyError('Too many redirects.')
  } finally {
    recordOutboundCall(
      rawUrl instanceof Request ? rawUrl.url : rawUrl,
      performance.now() - started,
      response ? { status: response.status, serverTiming: response.headers.get('server-timing') } : undefined,
    )
  }
}
