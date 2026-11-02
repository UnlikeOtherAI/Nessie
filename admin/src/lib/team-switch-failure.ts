import { AuthSessionApiError } from '@nessie/client-core'

// Definitive "renew the proof in person" answers. Unlike a network failure or
// a switch conflict, these can never resolve through refresh reconciliation:
// the source refresh credential is absent, revoked, or upstream-refused.
//
// `INTERACTION_REQUIRED` is the ordinary one rather than the exception. UOA
// refuses to move a proof-bearing refresh family onto another organisation at
// all, so every SSO session gets this answer for every switch, and the remedy
// UOA names is to restart target-bound authorization.
const REAUTHORIZATION_CODES = new Set([
  'INTERACTION_REQUIRED',
  'INVALID_REFRESH_TOKEN',
  'NO_REFRESH_TOKEN',
  'TEAM_SWITCH_REAUTH_REQUIRED',
])

/**
 * Classify a team-switch failure before touching the session. Missing or
 * non-renewable target proof is a dedicated reauthorization outcome — the
 * current UI/session stays exactly as it is (a session must never be cleared
 * merely because the refresh cookie is absent). Anything ambiguous still
 * reconciles through the ordinary refresh funnel.
 *
 * It lives here, below both callers, because the team picker and the
 * create-organisation flow ask the same question of the same failure and must
 * never drift into two answers.
 */
export const classifyTeamSwitchFailure = (
  error: unknown,
): 'ambiguous' | 'reauthorize' =>
  error instanceof AuthSessionApiError
    && error.code !== undefined
    && REAUTHORIZATION_CODES.has(error.code)
    ? 'reauthorize'
    : 'ambiguous'
