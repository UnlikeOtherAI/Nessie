import undici, { Agent, type RequestInit as UndiciRequestInit } from 'undici'

import { isLedgerEndpoint } from '../ledger-identity.js'
import { safeFetch, type SafeFetchOptions } from '../url-safety.js'
import { resolveWorkIdleLimitMs } from '../work-idle-limit.js'

/**
 * The transport a provider's inference request travels on
 * (docs/standards/tech-and-run-budgets.md → "Idle, never total").
 *
 * Undici's own clocks — `headersTimeout`, the wait for a response's headers,
 * and `bodyTimeout`, the wait between two of its chunks — default to five
 * minutes, which cut a slow model off long before the run's idle limit would:
 * a non-streamed answer sends its headers only once it is written, and a model
 * that thinks without streaming sends nothing for minutes. On this transport
 * both are the idle limit (`WORK_IDLE_LIMIT_MS`), so a request that is still
 * producing anything is never cut short, and one silent for that long ends at
 * the same one limit the rest of the run lives by. Other requests keep
 * undici's defaults.
 */
export const inferenceDispatcherTimeouts = (
  idleLimitMs: number = resolveWorkIdleLimitMs(),
): { bodyTimeout: number; headersTimeout: number } => ({ bodyTimeout: idleLimitMs, headersTimeout: idleLimitMs })

// One per process, so inference requests share a connection pool: a fresh
// dispatcher per request would cost a TCP and TLS handshake on every call.
let sharedDispatcher: Agent | undefined

/** The dispatcher every inference request to a fixed host shares. */
export const inferenceDispatcher = (): Agent => {
  sharedDispatcher ??= new Agent(inferenceDispatcherTimeouts())
  return sharedDispatcher
}

export type InferenceTransportOptions = {
  /** Health probes retain the transport's ordinary clocks. */
  operation?: 'inference' | 'health'
  /** Internal DNS/wire injection for synthetic transport fixtures. */
  pinnedFetchOptions?: SafeFetchOptions
}

/**
 * Provider URLs are resolved and pinned at dispatch, including embeddings and
 * health probes. Only the exact code/deployment-owned Ledger origin uses the
 * shared fixed-host dispatcher. Neither transport follows redirects: a new
 * destination must never inherit a bearer, signed identity, or request body.
 */
export const inferenceTransport = {
  fetch: (
    url: string, init: RequestInit, options: InferenceTransportOptions = {},
  ): Promise<Response> => {
    const inference = options.operation !== 'health'
    if (isLedgerEndpoint(url)) {
      return undici.fetch(url, {
        ...init,
        ...(inference ? { dispatcher: inferenceDispatcher() } : {}),
        redirect: 'manual',
      } as UndiciRequestInit) as unknown as Promise<Response>
    }
    return safeFetch(url, init, {
      ...options.pinnedFetchOptions,
      credentialsPresent: true,
      dispatcherTimeouts: inference ? inferenceDispatcherTimeouts() : undefined,
      maxRedirects: 0,
      redirectPolicy: 'none',
    })
  },
}
