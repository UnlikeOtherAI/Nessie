import {
  isSessionTokenRevoked,
  verifySessionToken,
  type SessionTokenClaims,
} from '../auth/session.js'
import { sendApiError } from '../lib/api.js'
import { readRefreshCookie } from '../lib/refresh-cookie.js'
import { hasActiveUserSession } from '../services/refresh-session-management.js'
import { exchangeUoaTeamSession, UoaTeamSessionError } from '../services/uoa-team-session.js'
import { identityMatchesTarget } from '../services/uoa-team-switch-intent.js'
import type { UoaSessionExchange } from '../services/uoa-session.js'
import type { RouteDeps } from './types.js'

// Team-switch recovery refusal helpers. Each preserves the exact response
// the login route sent inline; keep the codes and messages byte-identical.
export const rejectTeamTarget = (
  reply: Parameters<typeof sendApiError>[0],
): void => {
  sendApiError(
    reply,
    401,
    'TEAM_TARGET_MISMATCH',
    'The renewed session is not on the requested team. Try switching again.',
  )
}

export const rejectTeamIdentity = (
  reply: Parameters<typeof sendApiError>[0],
): void => {
  sendApiError(
    reply,
    401,
    'TEAM_IDENTITY_MISMATCH',
    'This sign-in belongs to a different account. Try switching again.',
  )
}

export const rejectTeamRecovery = rejectTeamIdentity

// Verify the Bearer Nessie session an expectedTeam discriminant must
// accompany: a live, unrevoked UOA access token for an existing local user
// with an immutable UOA identity bound. Returns null on any refusal — every
// caller rejects before any upstream exchange or local write.
export const verifyRecoveryBearer = async (
  request: Parameters<RouteDeps['getAuthorizationToken']>[0],
  deps: Pick<RouteDeps, 'authSecret' | 'getAuthorizationToken' | 'prisma'>,
): Promise<SessionTokenClaims | null> => {
  const { authSecret, getAuthorizationToken, prisma } = deps
  const bearer = getAuthorizationToken(request)
  if (!bearer) {
    return null
  }
  const verification = (await verifySessionToken(bearer, authSecret))
  if (!verification.ok) {
    return null
  }
  if (verification.claims.providerId !== 'uoa') {
    return null
  }
  // An account-bound recovery requires a finite, non-negative bearer UOA
  // credential epoch — matching the strict refresh/switch guard — so a
  // bearer whose UOA identity carries no (or an invalid/negative) epoch
  // fails closed before any upstream exchange. This claim-shape check runs
  // BEFORE the user-row read below so a malformed bearer leaves zero
  // database traffic, like every other bearer refusal.
  if (
    verification.claims.providerType !== 'uoa'
    || !verification.claims.uoaIdentity
    || verification.claims.uoaIdentity.tokenVersion === null
    || !Number.isSafeInteger(verification.claims.uoaIdentity.tokenVersion)
    || verification.claims.uoaIdentity.tokenVersion < 0
  ) {
    return null
  }
  const sessionUser = await prisma.user.findUnique({
    where: { id: verification.claims.sub },
    select: { tokenVersion: true },
  })
  if (
    !sessionUser
    || isSessionTokenRevoked(verification.claims, sessionUser.tokenVersion)
    || !(await hasActiveUserSession(
      prisma,
      verification.claims.sub,
      verification.claims.sid,
    ))
  ) {
    return null
  }
  return verification.claims
}

/**
 * A team switch with no browser (`teamSession: true`): the exact target's
 * session is issued by UOA from the sign-in the current session holds, read
 * through this request's own refresh cookie. The answer is shaped like a code
 * exchange, so the caller finishes it exactly as a team re-sign-in. The current
 * session is not touched. Returning to the session's own UOA team is a rotation
 * the ordinary switch already makes without UOA, so it is refused here.
 */
export const exchangeRecoveryTeamSession = async (
  request: Parameters<typeof readRefreshCookie>[0],
  deps: Pick<RouteDeps, 'encryptionKeyRing' | 'prisma'>,
  claims: SessionTokenClaims,
  target: { organizationId: string; teamId: string },
): Promise<{ identity: UoaSessionExchange['identity']; uoaSession: UoaSessionExchange }> => {
  if (!claims.uoaIdentity || identityMatchesTarget(claims.uoaIdentity, target)) {
    throw new UoaTeamSessionError('TEAM_SESSION_OWN_TEAM')
  }
  const rawRefreshToken = readRefreshCookie(request)
  if (!rawRefreshToken) throw new UoaTeamSessionError('TEAM_SWITCH_REAUTH_REQUIRED')
  const uoaSession = await exchangeUoaTeamSession(deps.prisma, { rawRefreshToken, userId: claims.sub,
    sessionId: claims.sid, target, encryption: deps.encryptionKeyRing })
  return { identity: uoaSession.identity, uoaSession }
}
