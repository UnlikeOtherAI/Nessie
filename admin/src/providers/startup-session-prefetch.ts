import { createAuthSessionApi, type AuthSessionApi } from '@nessie/client-core'
import { accessTokenTiming } from '../lib/access-token-timing'
import { getBaseUrl } from '../lib/api-client'
import { getSessionClientType } from '../lib/session-client'
import { isSiteAgentFrame } from '../lib/site-agent-frame-session'
import { loadStoredAccountSlot, loadStoredToken, loadStoredTokenMode } from '../lib/storage'
import { readIncomingTenantSession } from '../lib/tenant-session-handoff'
import { isAmbientRefreshBlocked } from './ambient-refresh-gate'

type SessionFetchResult = ReturnType<AuthSessionApi['fetchSession']>

type PrefetchedSession = {
  accountSlot: string | null
  baseUrl: string
  consumed: boolean
  promise: SessionFetchResult
  token: string
}

let pendingPrefetch: PrefetchedSession | null = null

/**
 * Starts the read-only `/api/auth/me` reconciliation request before
 * `initializeLocalization()` finishes so the API round-trip overlaps with
 * loading and parsing the locale catalog. Never touches single-use refresh
 * cookies: expired/due tokens still go through the session coordinator.
 */
export const prefetchStartupSession = (): void => {
  if (pendingPrefetch || typeof window === 'undefined') return
  if (isSiteAgentFrame() || isAmbientRefreshBlocked()) return
  if (readIncomingTenantSession(window.location?.href)) return
  const token = loadStoredToken()
  if (!token) return
  const mode = loadStoredTokenMode()
  const timing = accessTokenTiming(token)
  if (timing === 'expired' || (timing === 'due' && mode === 'renewable')) return
  const accountSlot = loadStoredAccountSlot()
  const baseUrl = getBaseUrl()
  const authApi = createAuthSessionApi(baseUrl, {
    accountSlot: () => accountSlot,
    sessionClient: getSessionClientType,
  })
  const promise = authApi.fetchSession(token)
  const entry: PrefetchedSession = { accountSlot, baseUrl, consumed: false, promise, token }
  pendingPrefetch = entry
  // Prevent an unhandled rejection if the document unmounts or signs out before consumption.
  void promise.catch(() => undefined)
}

/**
 * Consumes the startup `/api/auth/me` prefetch when the credential matches.
 * Keeps the slot readable across React StrictMode's synchronous double-effect
 * mount, then clears it before the caller's `await` continuation runs so later
 * retries always issue a fresh request.
 */
export const consumePrefetchedSession = (token: string | null): SessionFetchResult | null => {
  const current = pendingPrefetch
  if (!current || !token || current.token !== token) return null
  if (current.baseUrl !== getBaseUrl() || current.accountSlot !== loadStoredAccountSlot()) return null
  if (!current.consumed) {
    current.consumed = true
    const clear = () => {
      if (pendingPrefetch === current) pendingPrefetch = null
    }
    void current.promise.then(clear, clear)
  }
  return current.promise
}

export const clearPrefetchedSessionForTests = (): void => {
  pendingPrefetch = null
}
