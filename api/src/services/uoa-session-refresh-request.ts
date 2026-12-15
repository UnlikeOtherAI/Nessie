import { safeFetch } from '@nessie/runtime'

import type { UoaSessionHttpDeps } from './uoa-team-directory.js'

const REFRESH_ATTEMPT_TIMEOUT_MS = 60_000
const REFRESH_ATTEMPTS = 2

/**
 * A timed-out refresh may still rotate at UOA. Recover its deterministic
 * successor immediately, inside UOA's two-minute replay window, rather than
 * leaving the old credential for the next access-token renewal. Cold starts
 * have taken 28 seconds in production, so each attempt allows a full minute.
 * The exact URL, headers and body are retained; definitive refusals never retry.
 */
export const requestUoaRefreshTokens = async (
  url: URL,
  init: Pick<RequestInit, 'body' | 'headers'>,
  deps: UoaSessionHttpDeps,
): Promise<{ response: Response; payload?: unknown }> => {
  for (let attempt = 0; attempt < REFRESH_ATTEMPTS; attempt += 1) {
    try {
      const response = await safeFetch(url, {
        ...init,
        method: 'POST',
        signal: AbortSignal.timeout(REFRESH_ATTEMPT_TIMEOUT_MS),
      }, {
        fetchImpl: deps.fetchImpl,
        maxRedirects: 0,
        resolveHost: deps.resolveHost,
      })
      if (response.status >= 500 && attempt + 1 < REFRESH_ATTEMPTS) {
        await response.body?.cancel().catch(() => undefined)
        continue
      }
      // Read the successful body inside the retry boundary: headers alone do
      // not recover a successor when the connection drops halfway through JSON.
      return { response, ...(response.ok ? { payload: await response.json() } : {}) }
    } catch (error) {
      if (attempt + 1 === REFRESH_ATTEMPTS) throw error
    }
  }
  throw new Error('[uoa] refresh attempts exhausted')
}
