import {
  assertSafeUrl,
  assertSafeUrlPinned,
  createPinnedFetchAgent,
  pinnedConnect,
  pinnedFetch,
  resolveVettedAddresses,
  safeFetch as executorSafeFetch,
  UrlSafetyError,
  validatePublicHostname,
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

export {
  assertSafeUrl,
  assertSafeUrlPinned,
  createPinnedFetchAgent,
  pinnedConnect,
  pinnedFetch,
  resolveVettedAddresses,
  UrlSafetyError,
  validatePublicHostname,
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

/**
 * Thin timing wrapper around the shared `@nessie/executor-support/url-safety`
 * SSRF-hardened fetch (which performs 128-bit IPv6/IPv4/FQDN vetting and
 * per-hop DNS pinning directly for both Nessie server and Nessie Computer).
 */
export const safeFetch = async (
  rawUrl: string | URL | Request,
  init?: RequestInit,
  options?: SafeFetchOptions,
): Promise<Response> => {
  const started = performance.now()
  let response: Response | undefined
  try {
    response = await executorSafeFetch(rawUrl, init, options)
    return response
  } finally {
    const targetUrl = rawUrl instanceof Request ? rawUrl.url : rawUrl
    recordOutboundCall(
      targetUrl,
      performance.now() - started,
      response ? { status: response.status, serverTiming: response.headers.get('server-timing') } : undefined,
    )
  }
}
