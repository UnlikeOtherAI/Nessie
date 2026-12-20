import { withDeferredBuildFreshnessReload } from '../lib/build-freshness'
import { isSiteAgentFrame } from '../lib/site-agent-frame-session'
import { useEffect } from 'react'
import type { MeResponse } from '@nessie/schemas'
import { isRenewableAdmissionRefusal, type AuthSessionApi, type AuthSessionState, type BootstrapModeResponse,
  type SessionMutationCoordinator, type SessionPayload } from '@nessie/client-core'
import { clearStoredToken, loadStoredToken, loadStoredTokenMode, readStoredAccountSlot,
  storeAccountSlot, type StoredTokenMode } from '../lib/storage'
import { retireTeamContent } from '../lib/team-content-context'
import { setActiveWebPushUser } from '../lib/web-push'
import type { createImportedSessionApplyTracker } from '../lib/imported-session-policy'
import type { AmbientRefreshGateHost } from './ambient-refresh-gate-host'
import { signedOutReasonForRefusal, type SignedOutReason } from './session-startup'

type StoredSession = { accountSlot: string | null; mode: StoredTokenMode; token: string | null }
const storedSession = (fallbackAccountSlot: string | null): StoredSession => {
  const slot = readStoredAccountSlot()
  return {
    accountSlot: slot.matched ? slot.slot : fallbackAccountSlot,
    mode: loadStoredTokenMode(),
    token: loadStoredToken(),
  }
}

/** A storage event is an invalidation signal. Only /auth/me or refresh proves its replacement. */
export const useCrossTabSessionRecovery = (input: {
  accountSlotRef: { current: string | null }
  ambientRefreshGate: AmbientRefreshGateHost
  applySession: (payload: SessionPayload) => void
  authApi: AuthSessionApi
  clearTenantQueries: () => Promise<void>
  importedApplyTracker: ReturnType<typeof createImportedSessionApplyTracker>
  importedSessionTokenRef: { current: string | null }
  invalidate: SessionMutationCoordinator['invalidate']
  isExplicitRestorationPending?: () => boolean
  meRef: { current: MeResponse | null }
  setBootstrapState: (value: BootstrapModeResponse | null) => void
  setCoordinatorGeneration: (update: (value: number) => number) => void
  setMe: (value: MeResponse | null) => void
  setSessionState: (value: AuthSessionState) => void
  setSignedOutReason: (value: SignedOutReason | null) => void
  setToken: (value: string | null) => void
  tokenRef: { current: string | null }
}): void => {
  const { accountSlotRef, ambientRefreshGate, applySession, authApi, clearTenantQueries,
    importedApplyTracker, importedSessionTokenRef, invalidate, isExplicitRestorationPending, meRef, setBootstrapState,
    setCoordinatorGeneration, setMe, setSessionState, setSignedOutReason, setToken, tokenRef } = input
  useEffect(() => {
    if (isSiteAgentFrame()) return
    let generation = 0
    let retry: ReturnType<typeof setTimeout> | null = null
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== 'nessie.admin.token' || event.storageArea !== window.localStorage) return
      if (isExplicitRestorationPending?.()) return
      const previousAccountSlot = accountSlotRef.current
      const stored = storedSession(previousAccountSlot)
      if (stored.token === tokenRef.current) return
      const ownGeneration = ++generation
      if (retry) clearTimeout(retry)
      retry = null
      // Fence the old tab before any await: a pending read or mutation cannot
      // put old-team data back while the successor is being authenticated.
      const drained = invalidate()
      retireTeamContent()
      setActiveWebPushUser(null)
      tokenRef.current = null
      importedSessionTokenRef.current = null
      meRef.current = null
      setToken(null)
      setMe(null)
      setBootstrapState(null)
      setSessionState('loading')
      const cleared = clearTenantQueries()
      const current = (): boolean => generation === ownGeneration && loadStoredToken() === stored.token
      const complete = (): void => setCoordinatorGeneration((value) => value + 1)
      const resolveAccountSlot = (): string | null => {
        const latest = readStoredAccountSlot()
        return latest.matched ? latest.slot : (stored.accountSlot ?? previousAccountSlot)
      }
      const unauthenticated = (): void => {
        const slot = resolveAccountSlot()
        accountSlotRef.current = slot
        if (stored.token) clearStoredToken(slot)
        else storeAccountSlot(null, slot)
        setSessionState('unauthenticated')
        complete()
      }
      const verified = (payload: SessionPayload): void => {
        const slot = payload.accountSlot ?? resolveAccountSlot()
        accountSlotRef.current = slot
        const imported = stored.mode === 'imported' && payload.token === stored.token
        if (imported) importedApplyTracker.add(payload.token)
        try { applySession({ ...payload, accountSlot: slot }) } finally {
          if (imported) importedApplyTracker.delete(payload.token)
        }
        // The tab that signed in reopened the persisted fence; this one's
        // in-memory copy follows, or the session adopted here never renews.
        ambientRefreshGate.followPeerSignIn()
        complete()
      }
      let attempt = 0
      const reconcile = async (): Promise<void> => {
        try {
          await Promise.all([drained, cleared])
          if (!current()) return
          if (!stored.token) {
            unauthenticated()
            return
          }
          const snapshot = await authApi.fetchSession(stored.token)
          if (!current()) return
          if (snapshot.kind === 'authenticated') {
            verified({ me: snapshot.me, token: stored.token, accountSlot: resolveAccountSlot() })
            return
          }
          if (snapshot.kind === 'bootstrap') {
            accountSlotRef.current = resolveAccountSlot()
            tokenRef.current = stored.token
            importedSessionTokenRef.current = stored.mode === 'imported' ? stored.token : null
            setToken(stored.token)
            setBootstrapState(snapshot.bootstrap)
            setSessionState('bootstrap')
            complete()
            return
          }
          // A refused bearer says why this tab may end signed out; only
          // UnlikeOtherAI's live check is worth the renewal below.
          const refusal = snapshot.kind === 'refused' ? snapshot.code : null
          if (refusal) setSignedOutReason(signedOutReasonForRefusal(refusal))
          if (stored.mode === 'renewable' && (!refusal || isRenewableAdmissionRefusal(refusal))) {
            // A replaced bearer can have expired before the other tab opened.
            // One slot-bound refresh asks the server for the current session;
            // never infer its team from storage or silently choose another slot.
            const refreshed = await withDeferredBuildFreshnessReload(
              () => authApi.refresh({ accountSlot: resolveAccountSlot() }),
            )
            if (!current()) return
            if (refreshed) {
              verified(refreshed)
              return
            }
          }
          unauthenticated()
        } catch {
          if (!current()) return
          // An outage keeps the old content hidden and retries verification.
          retry = setTimeout(() => { void reconcile() }, Math.min(30_000, 1_000 * 2 ** attempt++))
        }
      }
      void reconcile()
    }
    window.addEventListener('storage', onStorage)
    return () => {
      generation += 1
      if (retry) clearTimeout(retry)
      window.removeEventListener('storage', onStorage)
    }
  }, [accountSlotRef, ambientRefreshGate, applySession, authApi, clearTenantQueries,
    importedApplyTracker, importedSessionTokenRef, invalidate, isExplicitRestorationPending, meRef, setBootstrapState,
    setCoordinatorGeneration, setMe, setSessionState, setSignedOutReason, setToken, tokenRef])
}
