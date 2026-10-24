import { AuthSessionApiError, type SessionMutationCoordinator } from '@nessie/client-core'

import {
  redeemLandingEntry, redeemTenantHandoff, renewTenantHandoff, type IncomingTenantSession,
} from '../lib/tenant-session-handoff'
import { applyExplicitSignIn, type AmbientRefreshGateHost } from './ambient-refresh-gate-host'

type RestoreHost = {
  ambientRefreshGate: AmbientRefreshGateHost
  clearSession: () => Promise<void>
  onConsumed: (path: string) => void | Promise<void>
  sessionMutations: SessionMutationCoordinator
}

/** One explicit entry owns restoration until it applies or definitively fails. */
export const createIncomingSessionRestoration = (incoming: IncomingTenantSession) => {
  let inFlight: Promise<void> | null = null
  let throttled = false
  let pending = true
  return {
    isPending: (): boolean => pending,
    restore: (host: RestoreHost): Promise<void> => {
      if (inFlight) return inFlight
      inFlight = (async () => {
        // A reload after fragment cleanup must not restore an unrelated saved
        // account. Only the successfully applied explicit entry reopens this.
        host.ambientRefreshGate.onTerminalStart()
        try {
          if (throttled && incoming.kind === 'handoff') {
            await renewTenantHandoff(incoming.cleanPath)
            return
          }
          await host.onConsumed(incoming.cleanPath)
          await applyExplicitSignIn(host, () => incoming.kind === 'handoff'
            ? redeemTenantHandoff(incoming.proof)
            : redeemLandingEntry(incoming.selector, incoming.target))
          pending = false
        } catch (error) {
          if (error instanceof AuthSessionApiError && error.status === 429) throttled = true
          if (error instanceof AuthSessionApiError && [400, 401, 403].includes(error.status)) {
            await host.clearSession()
            pending = false
            return
          }
          inFlight = null
          throw error
        }
      })()
      return inFlight
    },
  }
}
