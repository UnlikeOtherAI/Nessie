import { safeFetch as fetchPinned, type SafeFetchOptions } from '@nessie/executor-support/url-safety'
import { recordOutboundCall } from './request-timing.js'

export * from '@nessie/executor-support/url-safety'

/**
 * Keep server request timing around the shared executor transport. A UOA call
 * is recorded with its status and UOA's own `Server-Timing`, so a slow request
 * can say whether UOA was working or the call was waiting for a slot there.
 */
export const safeFetch = async (
  url: string | URL | Request, init?: RequestInit, options?: SafeFetchOptions,
): Promise<Response> => {
  const started = performance.now()
  let response: Response | undefined
  try {
    response = await fetchPinned(url, init, options)
    return response
  } finally {
    recordOutboundCall(url instanceof Request ? url.url : url, performance.now() - started,
      response ? { status: response.status, serverTiming: response.headers.get('server-timing') } : undefined)
  }
}
