import { useEffect } from 'react'
import {
  getAccessTokenExpiresAtMs,
  getAccessTokenRenewalDelayMs,
} from '@nessie/client-core'
import { ACCESS_TOKEN_RENEWAL_LEEWAY_MS } from '../lib/access-token-timing'
import type { SessionCredentialSnapshot } from '../lib/imported-session-policy'
import type { StoredTokenMode } from '../lib/storage'

const ACCESS_TOKEN_RENEWAL_RETRY_MS = 30_000
const MAX_TIMEOUT_DELAY_MS = 2_147_483_647
// The moments a document comes back after its timers may have been held:
// shown again, focused, revived from the back/forward cache, back online.
const RETURN_EVENTS: ReadonlyArray<readonly [() => EventTarget, string]> = [
  [() => window, 'focus'], [() => window, 'pageshow'], [() => window, 'online'],
  [() => document, 'visibilitychange'],
]

/**
 * Imported bearers expire in place; renewable sessions rotate before expiry.
 *
 * A hidden tab's timers are throttled or frozen, so a renewal scheduled while
 * it was in the background can still be pending when it comes back with a
 * bearer that is due or already expired. Every return event re-checks the
 * bearer and renews at once when it is due. Requests the return itself
 * triggers (React Query's refetch on focus and reconnect) do not race that
 * renewal: the API client asks before every request whether its bearer has
 * expired and, if so, waits for the coordinator's one in-flight refresh and
 * sends the renewed bearer instead (`renewExpiredBearer`, lib/api-client.ts),
 * so none of them pays a 401 round trip first.
 */
// Destructured, never held as one `input` object: the caller builds that
// object fresh on every render, and an effect that depended on it would tear
// down and rebuild the renewal timer on every render of the provider.
export const useAccessTokenRenewal = ({
  clearImportedSession,
  refreshAccessToken,
  sessionMode,
  token: sessionToken,
}: {
  clearImportedSession: (expectedToken: string) => Promise<void>
  refreshAccessToken: (expected?: SessionCredentialSnapshot) => Promise<string | null>
  sessionMode: StoredTokenMode
  token: string | null
}): void => {
  useEffect(() => {
    if (!sessionToken) return
    const token = sessionToken
    const expected = { mode: sessionMode, token }
    let cancelled = false
    let renewalTimer: ReturnType<typeof setTimeout> | null = null

    const clearRenewalTimer = (): void => {
      if (renewalTimer) {
        clearTimeout(renewalTimer)
        renewalTimer = null
      }
    }

    if (sessionMode === 'imported') {
      const clearImportedWhenExpired = (): void => {
        clearRenewalTimer()
        const expiresAt = getAccessTokenExpiresAtMs(token)
        if (expiresAt === null) return
        const delay = expiresAt - Date.now()
        if (delay <= 0) {
          void clearImportedSession(token)
          return
        }
        renewalTimer = setTimeout(
          clearImportedWhenExpired,
          Math.min(delay, MAX_TIMEOUT_DELAY_MS),
        )
      }
      const clearImportedOnReturn = (): void => {
        if (document.visibilityState === 'visible') clearImportedWhenExpired()
      }

      clearImportedWhenExpired()
      for (const [target, type] of RETURN_EVENTS) target().addEventListener(type, clearImportedOnReturn)
      return () => {
        clearRenewalTimer()
        for (const [target, type] of RETURN_EVENTS) target().removeEventListener(type, clearImportedOnReturn)
      }
    }

    const scheduleRenewal = (delayMs: number): void => {
      clearRenewalTimer()
      renewalTimer = setTimeout(() => {
        const remainingDelay = getAccessTokenRenewalDelayMs(
          token,
          Date.now(),
          ACCESS_TOKEN_RENEWAL_LEEWAY_MS,
        )
        if (remainingDelay === null) return
        if (remainingDelay > 0) {
          scheduleRenewal(remainingDelay)
          return
        }
        void renewAccessToken()
      }, Math.min(delayMs, MAX_TIMEOUT_DELAY_MS))
    }

    const renewAccessToken = async (): Promise<void> => {
      if (cancelled) return
      try {
        await refreshAccessToken(expected)
      } catch {
        if (!cancelled) scheduleRenewal(ACCESS_TOKEN_RENEWAL_RETRY_MS)
      }
    }

    const renewWhenDue = (): void => {
      if (document.visibilityState !== 'visible') return
      const delay = getAccessTokenRenewalDelayMs(
        token,
        Date.now(),
        ACCESS_TOKEN_RENEWAL_LEEWAY_MS,
      )
      if (delay === 0) {
        clearRenewalTimer()
        void renewAccessToken()
      }
    }

    const delay = getAccessTokenRenewalDelayMs(
      token,
      Date.now(),
      ACCESS_TOKEN_RENEWAL_LEEWAY_MS,
    )
    if (delay !== null) scheduleRenewal(delay)
    for (const [target, type] of RETURN_EVENTS) target().addEventListener(type, renewWhenDue)

    return () => {
      cancelled = true
      clearRenewalTimer()
      for (const [target, type] of RETURN_EVENTS) target().removeEventListener(type, renewWhenDue)
    }
  }, [
    clearImportedSession,
    refreshAccessToken,
    sessionMode,
    sessionToken,
  ])
}
