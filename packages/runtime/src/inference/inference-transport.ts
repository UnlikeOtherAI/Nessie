import undici, { Agent, type RequestInit as UndiciRequestInit } from 'undici'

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

/**
 * A provider inference request to a fixed host — an inference vendor's base
 * URL or Ledger's (docs/standards/egress.md, criterion (b)) — on the
 * idle-limit transport. Undici's own `fetch` with its own dispatcher: Node's
 * bundled `fetch` cannot take this package's dispatcher. A host a person or
 * the model can name goes through `safeFetch` with `inferenceDispatcherTimeouts`
 * instead. One object, read at every call, so a test stands its own wire in
 * for it as it does for `undici.fetch` (`t.mock.method`).
 */
export const inferenceTransport = {
  fetch: (url: string, init: RequestInit): Promise<Response> => undici.fetch(
    url, { ...init, dispatcher: inferenceDispatcher() } as UndiciRequestInit,
  ) as unknown as Promise<Response>,
}
