import type { MeResponse } from '@nessie/schemas'
export {
  ForeignSessionDetected,
  SessionMutationLoss,
  SessionMutationRejection,
  SessionSourcePreserved,
} from './session-mutation-errors.js'
import type { SessionMutationOutcome } from './session-mutation-coordinator.js'

export {
  createAccessTokenRefreshCoordinator,
  createSessionMutationCoordinator,
  type AccessTokenRefreshCoordinator,
  type SessionMutationCoordinator,
  type SessionMutationGuard,
  type SessionMutationOutcome,
  type SessionReconcileCoordinator,
} from './session-mutation-coordinator.js'

// The HTTP client for the session routes lives beside this module; the session
// vocabulary above and below it is imported from here.
export {
  AuthSessionApiError,
  createAuthSessionApi,
  type AuthSessionApi,
  type SessionSnapshot,
} from './auth-session-api.js'

export type AuthSessionState = 'authenticated' | 'bootstrap' | 'loading' | 'unauthenticated'

export type BootstrapInput = {
  bootstrapToken: string
  displayName: string
  email: string
  password: string
}

// An external identity-provider code exchange (PKCE) for session creation.
export type ExternalLoginInput = {
  code: string
  codeVerifier: string
  locale?: string
  providerId: string
  redirectUri: string
  organizationId?: string
  theme?: string
  /**
   * Where the browser goes once signed in. A UOA exchange whose directory holds
   * the team this address names answers `tenantHandoff`; otherwise the field is
   * absent and the caller takes its existing path.
   */
  browserHandoff?: { targetUrl: string }
  /**
   * For a browser that names no address: answer the address of the team this
   * exchange signs into as `tenantHandoff`, when that team has one.
   */
  activeTeamHandoff?: true
}

export type LoginInput =
  | {
      email: string
      password: string
    }
  | ExternalLoginInput

// Exact external (UOA) team a session must be scoped to.
export type ExpectedTeamTarget = {
  organizationId: string
  teamId: string
}

// An authenticated team-switch reauthorization: the external-auth code
// exchange, or (`teamSession`) UOA issuing the target's session from the
// sign-in this session already holds, plus the exact external team the
// renewed session must land on. The API rejects the exchange before any local
// mutation or Set-Cookie when the provider's active org/team differ.
export type RecoverTeamSessionInput = {
  expectedTeam: ExpectedTeamTarget
  // Team recovery is UOA-only: the expectedTeam discriminant is
  // defined against the identity provider's own active selection.
  providerId: 'uoa'
  browserHandoff?: { targetUrl: string }
  activeTeamHandoff?: true
} & (
  | { code: string; codeVerifier: string; redirectUri: string; organizationId?: string; theme?: string }
  | { teamSession: true }
)

// Persists the bearer token across reloads. On web this is backed by
// `localStorage`; on React Native the host injects an equivalent.
export type TokenStore = {
  clear: () => void
  load: () => string | null
  store: (token: string) => void
}

export type SessionPayload = {
  /**
   * The refresh-cookie slot this session's family lives in, attached here for
   * a host that manages several signed-in accounts (`accountSlot` option):
   * `null` is the original cookie. Absent for a host that does not, whose
   * payloads are exactly what the server sent.
   */
  accountSlot?: string | null
  /**
   * A UOA code exchange that created this person's Nessie account: their
   * first sign-in here. Absent on every other answer, so an older server's
   * payload reads as a returning person.
   */
  firstSignIn?: boolean
  localeWriteFailed?: boolean
  me: MeResponse
  token: string
  /** Where the browser goes next, when the server already verified the team address (team-hosts.md). */
  tenantHandoff?: { url: string }
  /** The team a redeemed handoff or landing entry was verified for; seeds the tenant team read. */
  tenantTeam?: { externalOrgId: string; externalTeamId: string }
  /** Signed organisation-path prefix, or null for a team-specific hostname. */
  tenantTeamPath?: string | null
}

/**
 * Which sign-in a cookie-bearing call is about: a named slot, `null` for the
 * original cookie, or `undefined` to use the host's current slot.
 */
export type AccountSlotChoice = { accountSlot?: string | null }

/**
 * True when an exchanged session is scoped to exactly the expected external
 * team. The session claims the active UOA org/team through
 * `me.uoaTeams` (the identity provider's own active selection).
 */
export const sessionMatchesExpectedTeam = (
  payload: SessionPayload,
  expected: ExpectedTeamTarget,
): boolean => {
  // Exactly one active UOA team may exist; an ambiguous multiple-active
  // response is rejected outright rather than pattern-matched.
  const active = (payload.me.uoaTeams ?? []).filter((team) => team.active)
  if (active.length !== 1) return false
  const [team] = active
  return team?.organizationId === expected.organizationId
    && team?.teamId === expected.teamId
}

/**
 * The preserved source session a team recovery starts from, captured by
 * the caller immediately inside the queued mutation thunk — never at enqueue
 * time, so it is the session that is current when the request is actually
 * sent. A decoded payload that misses the exact target is only the *source*
 * (applied but a rejected non-switch) when every one of these fields matches;
 * anything else is foreign.
 */
export type TeamSessionSource = {
  userId: string
  organizationId: string
  projectId: string
  teamId: string
  providerId: 'uoa'
}

/**
 * Capture the source session a guarded team recovery must preserve. Only
 * a UOA-authenticated session can recover onto a UOA team; any other
 * provider yields null and the recovery must refuse before it sends.
 */
export const captureTeamSessionSource = (
  me: MeResponse,
): TeamSessionSource | null => {
  if (me.auth.providerId !== 'uoa') return null
  return {
    userId: me.user.id,
    organizationId: me.context.organizationId,
    projectId: me.context.projectId,
    teamId: me.context.teamId,
    providerId: 'uoa',
  }
}

/**
 * Three-way classification of a team-recovery payload against the exact
 * requested external target and the captured source session. `target` when
 * the payload is the SAME person and provider as the captured source (same
 * local user id, UOA provider) AND its active UOA org/team are exactly the
 * requested pair; `source` when the payload is the preserved source session
 * (same local user id, local org/project/team, and UOA provider); `foreign`
 * otherwise. A payload that claims the exact requested UOA team but
 * belongs to a different user or a different provider is foreign, never the
 * target.
 */
export const classifyTeamSessionPayload = (
  payload: SessionPayload,
  expectedTeam: ExpectedTeamTarget,
  source: TeamSessionSource,
): SessionMutationOutcome => {
  const me = payload.me
  if (
    sessionMatchesExpectedTeam(payload, expectedTeam)
    && me.user.id === source.userId
    && me.auth.providerId === source.providerId
  ) {
    return { kind: 'target' }
  }
  if (
    me.user.id === source.userId
    && me.context.organizationId === source.organizationId
    && me.context.projectId === source.projectId
    && me.context.teamId === source.teamId
    && me.auth.providerId === source.providerId
  ) {
    return {
      kind: 'source',
      message: 'The session was renewed on the current team, but the switch did not complete. Try switching again.',
    }
  }
  return {
    kind: 'foreign',
    message: 'The renewed session did not land on the requested team. Try switching again.',
  }
}

const MAX_SAFE_JWT_EXPIRY_SECONDS = Math.floor(Number.MAX_SAFE_INTEGER / 1_000)

/**
 * Read a JWT's payload WITHOUT verifying it — for client-side bookkeeping such
 * as renewal scheduling or resume cursors only. Authentication still happens on
 * the server whenever the token is used.
 */
export const decodeJwtPayload = (token: string): Record<string, unknown> | null => {
  const payload = token.split('.')[1]
  if (!payload) return null

  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padding = '='.repeat((4 - (base64.length % 4)) % 4)
    const binary = atob(`${base64}${padding}`)
    const bytes = Uint8Array.from(binary, (character) => character.codePointAt(0) ?? 0)
    const decoded = JSON.parse(new TextDecoder().decode(bytes)) as unknown
    return decoded !== null && typeof decoded === 'object'
      ? decoded as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

/**
 * Read an access token's expiry solely to schedule a renewal. Authentication
 * still happens on the server when the token is used or refreshed.
 */
export const getAccessTokenExpiresAtMs = (token: string): number | null => {
  const exp = decodeJwtPayload(token)?.exp
  if (
    typeof exp !== 'number'
    || !Number.isSafeInteger(exp)
    || exp <= 0
    || exp > MAX_SAFE_JWT_EXPIRY_SECONDS
  ) {
    return null
  }

  return exp * 1_000
}

/**
 * Return the delay before an access token should be renewed. `null` means the
 * token cannot be scheduled and normal startup/401 recovery remains in charge.
 */
export const getAccessTokenRenewalDelayMs = (
  token: string,
  nowMs = Date.now(),
  renewalLeewayMs = 120_000,
): number | null => {
  const expiresAtMs = getAccessTokenExpiresAtMs(token)
  if (expiresAtMs === null) return null

  return Math.max(0, expiresAtMs - nowMs - Math.max(0, renewalLeewayMs))
}

// Re-scope the session to another team the user already belongs to. The
// server re-validates membership of the full org/project/team triple.
export type SwitchContextInput = {
  organizationId: string
  projectId: string
  teamId: string
}

export type SwitchUoaTeamInput = {
  organizationId: string
  teamId: string
  /** Answer the switched team's address with its handoff (`tenantHandoff`) when it has one. */
  browserHandoff?: boolean
}
