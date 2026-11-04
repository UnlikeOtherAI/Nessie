import { AuthSessionApiError, type SessionMutationCoordinator, type SessionPayload } from '@nessie/client-core'
import type { QueryClient } from '@tanstack/react-query'

import { tenantHostKeys } from '../facades/team/keys'
import { readRedeemedTenantTeam } from '../lib/browser-handoff'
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
const seedRedeemedTeam = (host: RestoreHost, payload: SessionPayload, cleanPath: string): SessionPayload => {
  const team = readRedeemedTenantTeam(payload)
  const prefix = payload.tenantTeamPath
  // An origin-only proof cannot answer an organisation's path lookup. Bind
  // the seed to the issuer's verified prefix, before router bootstrap exists.
  if (team && (typeof prefix === 'string' || prefix === null)) {
    const pathname = new URL(cleanPath, window.location.origin).pathname
    const segment = pathname.split('/')[1] ?? ''
    if (prefix !== null && prefix !== (segment ? `/${segment}` : '')) return payload
    host.queryClient.setQueryData(
      tenantHostKeys.team(window.location.hostname, prefix?.slice(1) || null), { team },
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
            : await redeemLandingEntry(incoming.selector, incoming.target), incoming.cleanPath))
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
