import { safeFetch as fetchPinned, type SafeFetchOptions } from '@nessie/executor-support/url-safety'
import { recordOutboundCall } from './request-timing.js'

export * from '@nessie/executor-support/url-safety'

/** Keep server request timing around the shared executor transport. */
export const safeFetch = async (
  url: string | URL | Request, init?: RequestInit, options?: SafeFetchOptions,
): Promise<Response> => {
  const started = performance.now()
  try { return await fetchPinned(url, init, options) }
  finally { recordOutboundCall(url instanceof Request ? url.url : url, performance.now() - started) }
}
