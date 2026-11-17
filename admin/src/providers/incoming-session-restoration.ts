import {
  AuthSessionApiError, type ExternalLoginInput, type SessionMutationCoordinator, type SessionPayload,
} from '@nessie/client-core'
import type { QueryClient } from '@tanstack/react-query'

import { tenantHostKeys } from '../facades/team/keys'
import { readRedeemedTenantTeam } from '../lib/browser-handoff'
import { clearPendingExternalAuthMatching } from '../lib/pkce'
import { clearPortableSignIn } from '../lib/portable-sign-in'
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
  /** Exchanges a sign-in code that arrived on this address for a session of its own. */
  signIn: (input: ExternalLoginInput) => Promise<SessionPayload>
  /** Runs once that session has applied. */
  afterSignIn?: (payload: SessionPayload) => void
}

/** What a code that arrived on a team's address is exchanged with: its own address and its pending record. */
const signInExchange = (incoming: Extract<IncomingTenantSession, { kind: 'sign-in' }>): ExternalLoginInput => ({
  code: incoming.code,
  codeVerifier: incoming.signIn.codeVerifier,
  providerId: incoming.signIn.providerId,
  redirectUri: incoming.redirectUri,
  ...(incoming.signIn.organizationId ? { organizationId: incoming.signIn.organizationId } : {}),
  ...(incoming.signIn.theme ? { theme: incoming.signIn.theme } : {}),
  ...(incoming.signIn.locale ? { locale: incoming.signIn.locale } : {}),
})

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
  let controller: AbortController | null = null
  let retryAt = 0
  let throttled = false
  let pending = true
  let automatic = true
  const restore = (host: RestoreHost): Promise<void> => {
    if (!pending) return Promise.resolve()
    if (inFlight) return inFlight
    if (Date.now() < retryAt) {
      return Promise.reject(new AuthSessionApiError('Entry is rate limited.', 'HANDOFF_FAILED', 429,
        Math.ceil((retryAt - Date.now()) / 1_000)))
    }
    const attempt = new AbortController()
    controller = attempt
    inFlight = (async () => {
      // Fragment cleanup must never permit another saved account to take over.
      host.ambientRefreshGate.onTerminalStart()
      try {
        if (throttled && incoming.kind === 'handoff') {
          await renewTenantHandoff(incoming.cleanPath, attempt.signal)
          // Navigation may take time or be blocked. Only an explicit retry may replace it.
          automatic = false
          return
        }
        await host.onConsumed(incoming.cleanPath)
        // This address is where the code arrived; no other will finish it. A
        // sign-in that also began here left its own pending record, spent with the copy.
        if (incoming.kind === 'sign-in') {
          clearPortableSignIn(incoming.signIn)
          clearPendingExternalAuthMatching(incoming.signIn.state)
        }
        const applied = await applyExplicitSignIn(host, async () => {
          attempt.signal.throwIfAborted()
          const payload = incoming.kind === 'handoff'
            ? await redeemTenantHandoff(incoming.proof, attempt.signal)
            : incoming.kind === 'sign-in'
              ? await host.signIn(signInExchange(incoming))
              : await redeemLandingEntry(incoming.selector, incoming.target, attempt.signal)
          attempt.signal.throwIfAborted()
          return seedRedeemedTeam(host, payload, incoming.cleanPath)
        })
        pending = false
        if (incoming.kind === 'sign-in') host.afterSignIn?.(applied)
      } catch (error) {
        if (error instanceof AuthSessionApiError && error.status === 429) {
          throttled = true
          retryAt = Date.now() + (error.retryAfterSeconds ?? 600) * 1_000
        }
        if (error instanceof AuthSessionApiError && [400, 401, 403].includes(error.status)) {
          await host.clearSession()
          pending = false
          return
        }
        throw error
      }
    })().finally(() => {
      inFlight = null
      controller = null
    })
    return inFlight
  }
  return {
    /** What arrived: a session from another address, or a sign-in finishing on this one. */
    kind: incoming.kind,
    isPending: (): boolean => pending,
    canRestoreAutomatically: (): boolean => automatic,
    restore: (host: RestoreHost): Promise<void> => automatic ? restore(host) : Promise.resolve(),
    /** Cancel only this transport; drain its coordinator operation before retrying the same entry. */
    retry: async (host: RestoreHost): Promise<void> => {
      // An early click must not retire the scheduled post-cooldown attempt.
      if (Date.now() < retryAt) return restore(host)
      // A code is spent by the exchange that carries it, and that request
      // cannot be withdrawn: an attempt still in flight is joined, never raced.
      if (incoming.kind === 'sign-in' && inFlight) return inFlight
      // Retire automatic ownership before abort can reach its retry scheduler.
      automatic = false
      controller?.abort()
      await inFlight?.catch(() => undefined)
      await restore(host)
    },
  }
}
