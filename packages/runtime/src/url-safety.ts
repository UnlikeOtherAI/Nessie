import { lookup } from 'node:dns/promises'
import { isIP, type Socket } from 'node:net'
import type { Agent } from 'undici'
import {
  createPinnedFetchAgent as executorCreatePinnedFetchAgent,
  pinnedConnect as executorPinnedConnect,
  pinnedFetch as executorPinnedFetch,
  UrlSafetyError,
  type AssertSafeUrlOptions,
  type DispatcherTimeouts,
  type PinnedConnectOptions,
  type ResolveHost,
  type SafeFetchOptions,
  type SafeUrlResolution,
} from '@nessie/executor-support/url-safety'
import {
  isCredentialHeaderName,
  normalizeFetchHeaders,
  planRedirect,
  resolveRedirectPolicy,
} from './redirect-policy.js'
import { recordOutboundCall } from './request-timing.js'

export * from '@nessie/executor-support/url-safety'

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'host.docker.internal',
  'gateway.docker.internal',
  'metadata.google.internal',
  'metadata.goog',
])

const defaultResolveHost: ResolveHost = async (hostname) => {
  const addresses = await lookup(hostname, { all: true, verbatim: true })
  return addresses.map((entry) => entry.address)
}

const isBlockedIpv4Address = (value: string): boolean => {
  const parts = value.split('.').map((part) => Number.parseInt(part, 10))
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part) || part < 0 || part > 255)) {
    return true
  }
  const [first, second] = parts
  if (first === undefined || second === undefined) return true
  return (
    first === 0
    || first === 10
    || first === 127
    || (first === 100 && second >= 64 && second <= 127)
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 0)
    || (first === 192 && second === 168)
    || (first === 198 && (second === 18 || second === 19))
    || (first === 198 && second === 51)
    || (first === 203 && second === 0)
    || first >= 224
  )
}

const parseIpv6Half = (half: string, allowIpv4Tail: boolean): number[] | null => {
  if (!half) return []
  const tokens = half.split(':')
  const words: number[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    if (allowIpv4Tail && i === tokens.length - 1 && token.includes('.')) {
      if (isIP(token) !== 4) return null
      const octets = token.split('.').map((part) => Number.parseInt(part, 10))
      if (octets.length !== 4 || octets.some((octet) => Number.isNaN(octet) || octet < 0 || octet > 255)) {
        return null
      }
      words.push(((octets[0]! << 8) | octets[1]!), ((octets[2]! << 8) | octets[3]!))
      continue
    }
    if (!/^[0-9a-f]{1,4}$/i.test(token)) return null
    words.push(Number.parseInt(token, 16))
  }
  return words
}

const parseIpv6Words = (raw: string): number[] | null => {
  if (raw.includes('%')) return null
  const halves = raw.split('::')
  if (halves.length > 2) return null
  if (halves.length === 1) {
    const words = parseIpv6Half(halves[0]!, true)
    return words && words.length === 8 ? words : null
  }
  const left = parseIpv6Half(halves[0]!, false)
  const right = parseIpv6Half(halves[1]!, true)
  if (!left || !right || left.length + right.length >= 8) return null
  return [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right]
}

/**
 * Strictly allow only public Global Unicast IPv6 (`2000::/3`), excluding
 * special-purpose tunneling/documentation/benchmarking blocks (RFC 6890,
 * RFC 9637). This numerically blocks loopback, unspecified, ULA, link-local,
 * multicast, IPv4-mapped/compatible, NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`),
 * 6to4 (`2002::/16`), Teredo (`2001::/32`), discard (`100::/64`), and zone IDs.
 */
const isBlockedIpv6Address = (value: string): boolean => {
  const words = parseIpv6Words(value)
  if (!words) return true
  const [w0, w1, w2] = words
  if (w0 === undefined || w1 === undefined || w2 === undefined) return true
  if ((w0 & 0xe000) !== 0x2000) return true
  if (w0 === 0x2002) return true // 6to4
  if (w0 === 0x2001 && w1 === 0x0000) return true // Teredo
  if (w0 === 0x2001 && w1 === 0x0002 && w2 === 0x0000) return true // Benchmarking
  if (w0 === 0x2001 && (w1 & 0xfff0) === 0x0010) return true // ORCHID
  if (w0 === 0x2001 && (w1 & 0xfff0) === 0x0020) return true // ORCHIDv2
  if (w0 === 0x2001 && w1 === 0x0db8) return true // Documentation
  if (w0 === 0x3fff && (w1 & 0xf000) === 0x0000) return true // RFC 9637 Documentation
  return false
}

const isBlockedIpAddress = (value: string): boolean => {
  if (value.includes('%')) return true
  const version = isIP(value)
  if (version === 4) return isBlockedIpv4Address(value)
  if (version === 6) return isBlockedIpv6Address(value)
  return true
}

/** Structural admission for stored discovery URLs; every dial additionally resolves and pins DNS. */
export const validatePublicHostname = (rawHostname: string): string => {
  const unwrapped = rawHostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (unwrapped.includes('%')) {
    throw new UrlSafetyError('Private or local network URLs are not allowed.')
  }
  const hostname = unwrapped.replace(/\.+$/, '')
  if (
    !hostname
    || BLOCKED_HOSTNAMES.has(hostname)
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.local')
    || (isIP(hostname) !== 0 && isBlockedIpAddress(hostname))
  ) {
    throw new UrlSafetyError('Private or local network URLs are not allowed.')
  }
  return hostname
}

export const resolveVettedAddresses = async (
  rawHostname: string,
  options?: AssertSafeUrlOptions,
): Promise<string[]> => {
  const hostname = validatePublicHostname(rawHostname)
  if (isIP(hostname) !== 0) return [hostname]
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

export const createPinnedFetchAgent = (addresses: string[], timeouts?: DispatcherTimeouts): Agent =>
  executorCreatePinnedFetchAgent(
    addresses.filter((address) => !isBlockedIpAddress(address)),
    timeouts,
  )

export const pinnedFetch = async (
  rawUrl: string | URL | Request,
  init?: RequestInit,
  options?: SafeFetchOptions,
): Promise<Response> => {
  const targetUrl = rawUrl instanceof Request ? rawUrl.url : rawUrl
  const { addresses } = await resolveAndValidate(targetUrl, options)
  return executorPinnedFetch(rawUrl, init, { ...options, resolveHost: async () => addresses })
}

export const pinnedConnect = async (
  rawUrl: string | URL,
  options?: PinnedConnectOptions,
): Promise<{ socket: Socket; url: URL }> => {
  const { addresses } = await resolveAndValidate(rawUrl, options)
  return executorPinnedConnect(rawUrl, { ...options, resolveHost: async () => addresses })
}

/**
 * Keep server request timing and strict IPv6/FQDN validation around the shared
 * executor transport across the initial request and every redirect hop.
 */
export const safeFetch = async (
  url: string | URL | Request, init?: RequestInit, options?: SafeFetchOptions & {
    refuseDowngrade?: boolean
    /** Caller-defined header names can carry credentials unknown to the shared policy. */
    stripHeadersOnCrossOrigin?: boolean
  },
): Promise<Response> => {
  const started = performance.now()
  let response: Response | undefined
  try {
    const headers = normalizeFetchHeaders(url, init)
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
      method: init?.method ?? (url instanceof Request ? url.method : undefined),
      url: new URL(url instanceof Request ? url.url : url),
    }

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const { addresses, url: hopUrl } = await resolveAndValidate(hopState.url, options)
      const hopInit: RequestInit = {
        ...init,
        body: hopState.body,
        headers: [...hopState.headers],
        method: hopState.method,
      }
      response = await executorPinnedFetch(hopUrl, hopInit, {
        ...options,
        resolveHost: async () => addresses,
      })
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (location) await response.body?.cancel().catch(() => undefined)
        const decision = planRedirect({
          body: hopState.body,
          credentialsPresent,
          headers: hopState.headers,
          location,
          method: hopState.method,
          policy,
          status: response.status,
          url: location ? new URL(location, hopUrl) : hopUrl,
          viaUrl: hopUrl,
        })
        if (decision.type === 'follow') {
          if (options?.refuseDowngrade && hopUrl.protocol === 'https:' && decision.hop.url.protocol === 'http:') {
            throw new UrlSafetyError('Refusing HTTPS to HTTP redirect.')
          }
          if (options?.stripHeadersOnCrossOrigin && hopUrl.origin !== decision.hop.url.origin) {
            decision.hop.headers.clear()
          }
          hopState = decision.hop
          continue
        }
      }
      return response
    }
    throw new UrlSafetyError('Too many redirects.')
  } finally {
    recordOutboundCall(url instanceof Request ? url.url : url, performance.now() - started,
      response ? { status: response.status, serverTiming: response.headers.get('server-timing') } : undefined)
  }
}
