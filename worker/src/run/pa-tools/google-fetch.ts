import { safeFetch } from '@nessie/runtime'

/**
 * The IP-pinned transport every Google tool except Calendar's uses.
 *
 * Provider fetches carry their own timeout: safeFetch sets none, so a Google
 * endpoint that accepts the connection and then stalls would outlive the
 * loop's per-tool timeout, leaving the socket orphaned against the worker's
 * pool while the loop reports a timeout and possibly retries a mutating call
 * that later completes. Same precedent as the web fetch in content-tools.
 * `timeoutMs` is a parameter only so a test can shrink it; production callers
 * never pass it. The signal is MERGED into the caller's init, never a
 * replacement for it. The body stream and headers pass through, so a bounded
 * read can stop a download mid-stream.
 */
const GOOGLE_PROVIDER_TIMEOUT_MS = 15_000

export interface GoogleFetchResponse {
  body: Response['body']
  headers: Response['headers']
  ok: boolean
  status: number
  json: () => Promise<unknown>
  text: () => Promise<string>
}

export const googleFetch = async (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
  timeoutMs: number = GOOGLE_PROVIDER_TIMEOUT_MS,
): Promise<GoogleFetchResponse> => {
  const response = await safeFetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  })
  return {
    body: response.body,
    headers: response.headers,
    ok: response.ok,
    status: response.status,
    json: () => response.json(),
    text: () => response.text(),
  }
}
