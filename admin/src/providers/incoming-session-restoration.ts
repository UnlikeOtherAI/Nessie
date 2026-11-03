import { AuthSessionApiError, type SessionMutationCoordinator } from '@nessie/client-core'
import type { QueryClient } from '@tanstack/react-query'

import { tenantHostKeys } from '../facades/team/keys'
import { readRedeemedTenantTeam, type BrowserHandoffPayload } from '../lib/browser-handoff'
import { currentTeamPath } from '../lib/team-path'
import {
  redeemLandingEntry, redeemTenantHandoff, renewTenantHandoff, type IncomingTenantSession,
} from '../lib/tenant-session-handoff'
import { applyExplicitSignIn, type AmbientRefreshGateHost } from './ambient-refresh-gate-host'

export type RestoreHost = {
  ambientRefreshGate: AmbientRefreshGateHost
  clearSession: () => Promise<void>
  onConsumed: (path: string) => void | Promise<void>
  /** Receives the redeemed proof's team, so the gate's team read is already answered. */
  queryClient: Pick<QueryClient, 'setQueryData'>
  sessionMutations: SessionMutationCoordinator
}

/**
 * A proof the server verified for this address names its team. Writing it
 * where `useTenantTeam` reads — before the session applies — lets the
 * destination mount without asking `GET /api/hosts/team` the same question.
 */
const seedRedeemedTeam = (host: RestoreHost, payload: BrowserHandoffPayload): BrowserHandoffPayload => {
  const team = readRedeemedTenantTeam(payload)
  if (team) {
    host.queryClient.setQueryData(
      tenantHostKeys.team(window.location.hostname, currentTeamPath().slice(1) || null), { team },
    )
  }
  return payload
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
          await applyExplicitSignIn(host, async () => seedRedeemedTeam(host, incoming.kind === 'handoff'
            ? await redeemTenantHandoff(incoming.proof)
            : await redeemLandingEntry(incoming.selector, incoming.target)))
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
