import {
  AuthSessionApiError, type ExternalLoginInput, type SessionMutationCoordinator, type SessionPayload,
} from '@nessie/client-core'
import type { QueryClient } from '@tanstack/react-query'

import { tenantHostKeys } from '../facades/team/keys'
import { readRedeemedTenantTeam } from '../lib/browser-handoff'
import { deferBuildFreshnessReload } from '../lib/build-freshness'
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

const isTransientRestorationFailure = (error: unknown): boolean => {
  if (error instanceof AuthSessionApiError) return error.status >= 500
  if (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') return false
  if (error instanceof Error && error.name === 'AbortError') return false
  return true
}

/** One explicit entry owns restoration until it applies or definitively fails. */
export const createIncomingSessionRestoration = (incoming: IncomingTenantSession) => {
  let inFlight: Promise<void> | null = null
  let controller: AbortController | null = null
  let retryAt = 0
  let needsRenewal = false
  let hadTransientFailure = false
  let pending = true
  let automatic = true
  let releaseBuildFreshness: (() => void) | null = null
  const holdBuildFreshness = (): void => {
    if (!releaseBuildFreshness) releaseBuildFreshness = deferBuildFreshnessReload()
  }
  const finishPending = (): void => {
    pending = false
    const release = releaseBuildFreshness
    releaseBuildFreshness = null
    release?.()
  }
  const restore = (host: RestoreHost): Promise<void> => {
    if (!pending) return Promise.resolve()
    if (inFlight) return inFlight
    if (Date.now() < retryAt) {
      return Promise.reject(new AuthSessionApiError('Entry is rate limited.', 'HANDOFF_FAILED', 429,
        Math.ceil((retryAt - Date.now()) / 1_000)))
    }
    const attempt = new AbortController()
    controller = attempt
    holdBuildFreshness()
    inFlight = (async () => {
      // Fragment cleanup must never permit another saved account to take over,
      // but stay tab-local so a mid-flight reload never traps the origin behind
      // a persisted terminal marker.
      host.ambientRefreshGate.blockLocal()
      try {
        if (needsRenewal && incoming.kind === 'handoff') {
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
        await applyExplicitSignIn(host, async () => {
          attempt.signal.throwIfAborted()
          const payload = incoming.kind === 'handoff'
            ? await redeemTenantHandoff(incoming.proof, attempt.signal)
            : incoming.kind === 'sign-in'
              ? await host.signIn(signInExchange(incoming))
              : await redeemLandingEntry(incoming.selector, incoming.target, attempt.signal)
          attempt.signal.throwIfAborted()
          return seedRedeemedTeam(host, payload, incoming.cleanPath)
        })
        finishPending()
      } catch (error) {
        if (error instanceof AuthSessionApiError && error.status === 429) {
          needsRenewal = true
          retryAt = Date.now() + (error.retryAfterSeconds ?? 600) * 1_000
        }
        if (
          incoming.kind === 'handoff'
          && hadTransientFailure
          && error instanceof AuthSessionApiError
          && error.status === 401
          && error.code === 'HANDOFF_INVALID'
        ) {
          needsRenewal = true
          await renewTenantHandoff(incoming.cleanPath, attempt.signal)
          automatic = false
          return
        }
        if (isTransientRestorationFailure(error)) {
          hadTransientFailure = true
        }
        if (error instanceof AuthSessionApiError && [400, 401, 403].includes(error.status)) {
          await host.clearSession()
          finishPending()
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
    dispose: (): void => {
      const release = releaseBuildFreshness
      releaseBuildFreshness = null
      release?.()
    },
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
