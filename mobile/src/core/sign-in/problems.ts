import type { SessionOutcome } from '../contract'
import { ReadRefusedError } from '../navigation/read'

/** Every way a sign-in can end without a session. Each has its own words in `locales`. */
export type SignInReason =
  | 'cancelled' | 'expired' | 'unconfirmed' | 'failed' | 'offline' | 'limited' | 'unavailable'
  | 'accessDenied' | 'accessUnavailable' | 'accessUnverified' | 'deactivated' | 'membershipEnded'
  | 'credentials' | 'accountLimit' | 'accountConflict' | 'roleUnknown' | 'providerGone' | 'otherTeam'

export type SignInProblem = {
  reason: SignInReason
  /** How long the server asked to wait, for `limited`. */
  minutes?: number
}

const REASONS: Readonly<Record<string, SignInReason>> = {
  INVALID_CREDENTIALS: 'credentials',
  SERVICE_ACCESS_DENIED: 'accessDenied',
  SERVICE_ACCESS_UNAVAILABLE: 'accessUnavailable',
  ACCOUNT_DEACTIVATED: 'deactivated',
  ORGANIZATION_MEMBERSHIP_REQUIRED: 'membershipEnded',
  UOA_ACCESS_REVOKED: 'accessUnverified',
  UOA_SELECTED_TEAM_REQUIRED: 'accessUnverified',
  ACCOUNT_LIMIT_REACHED: 'accountLimit',
  UOA_IDENTITY_CONFLICT: 'accountConflict',
  UOA_ROLE_UNRECOGNIZED: 'roleUnknown',
  PROVIDER_NOT_FOUND: 'providerGone',
  PROVIDER_NOT_SUPPORTED: 'providerGone',
  PROVIDER_REQUIRED: 'providerGone',
  TEAM_TARGET_MISMATCH: 'otherTeam',
  TEAM_IDENTITY_MISMATCH: 'otherTeam',
}

const DEFAULT_WAIT_SECONDS = 600

export const limited = (seconds?: number): SignInProblem =>
  ({ reason: 'limited', minutes: Math.max(1, Math.ceil((seconds ?? DEFAULT_WAIT_SECONDS) / 60)) })

/** What the server's code means to a person. An unknown one is a plain failure. */
export const reasonOf = (code: string | null | undefined): SignInReason => REASONS[code ?? ''] ?? 'failed'

/** The words for an answer that carries no session. */
export const problemOf = (outcome: Exclude<SessionOutcome, { kind: 'signed-in' }>): SignInProblem => {
  switch (outcome.kind) {
    case 'unavailable':
      if (outcome.status === null) return { reason: 'offline' }
      return outcome.status === 429 ? limited(outcome.retryAfterSeconds) : { reason: 'unavailable' }
    case 'refused': case 'signed-out': return { reason: reasonOf(outcome.code) }
    // The provider was just asked for this proof and its answer was not enough.
    case 'reauthorise': return { reason: 'unconfirmed' }
  }
}

/** An answer of a public route that is no success. */
export const refusedAnswer = (
  status: number, code: string | null, retryAfter: string | null,
): SignInProblem => {
  if (status === 429) {
    const seconds = Number(retryAfter)
    return limited(retryAfter && Number.isFinite(seconds) ? seconds : undefined)
  }
  return { reason: status >= 500 ? 'unavailable' : reasonOf(code) }
}

/** The words for a request that failed on its way or was refused. */
export const problemOfError = (error: unknown): SignInProblem => {
  // `fetch` rejects with a TypeError when no answer came, and with nothing else.
  if (!(error instanceof ReadRefusedError)) return { reason: error instanceof TypeError ? 'offline' : 'failed' }
  return error.status === 429 ? limited() : { reason: error.status >= 500 ? 'unavailable' : reasonOf(error.code) }
}

/** Why the server ended a session. `ended` is the plain end of one: it ran out, or it was closed elsewhere. */
export const endedReason = (code: string): SignInReason | 'ended' => {
  const reason = reasonOf(code)
  return reason === 'failed' ? 'ended' : reason
}
