import { useCallback, useRef } from 'react'
import { AuthSessionApiError, type SessionMutationCoordinator } from '@nessie/client-core'

import { readTenantHandoff, redeemTenantHandoff } from '../lib/tenant-session-handoff'
import { applyExplicitSignIn, type AmbientRefreshGateHost } from './ambient-refresh-gate-host'

type Input = {
  ambientRefreshGate: AmbientRefreshGateHost
  clearSession: () => Promise<void>
  onConsumed: (path: string) => void | Promise<void>
  sessionMutations: SessionMutationCoordinator
}

/** A failed incoming handoff cannot wake a different account stored on this origin. */
export const useTenantHandoffRestoration = ({
  ambientRefreshGate, clearSession, onConsumed, sessionMutations,
}: Input): (() => Promise<void>) | undefined => {
  const incoming = useRef(typeof window === 'undefined' ? null : readTenantHandoff(window.location?.href))
  const inFlight = useRef<Promise<void> | null>(null)
  const restore = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current
    const handoff = incoming.current
    if (!handoff) return Promise.resolve()
    inFlight.current = (async () => {
      try {
        // Await the framework's committed replacement before redemption can
        // apply a session or mount a route. The in-memory attempt owns retry.
        await onConsumed(handoff.cleanPath)
        await applyExplicitSignIn({ ambientRefreshGate, sessionMutations },
          () => redeemTenantHandoff(handoff.proof))
      } catch (error) {
        if (error instanceof AuthSessionApiError && [400, 401, 403].includes(error.status)) {
          ambientRefreshGate.onTerminalStart()
          await clearSession()
          return
        }
        inFlight.current = null
        throw error
      }
    })()
    return inFlight.current
  }, [ambientRefreshGate, clearSession, onConsumed, sessionMutations])
  return incoming.current ? restore : undefined
}
