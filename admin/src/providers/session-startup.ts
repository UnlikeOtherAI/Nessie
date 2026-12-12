import type { AdmissionRefusalCode, AuthSessionState } from '@nessie/client-core'
import type { MeResponse } from '@nessie/schemas'
import {
  loadStoredAccountSlot,
  loadStoredToken,
  loadStoredTokenMode,
  type StoredTokenMode,
} from '../lib/storage'
import { accessTokenTiming } from '../lib/access-token-timing'
import { getBaseUrl } from '../lib/api-client'
import { readSessionSnapshot } from '../lib/session-snapshot-storage'
import { activateTeamContent } from '../lib/team-content-context'
import { setActiveWebPushUser } from '../lib/web-push'
import { isAmbientRefreshBlocked } from './ambient-refresh-gate'
import { readIncomingTenantSession } from '../lib/tenant-session-handoff'

/** The origin every session snapshot and content generation is scoped to. */
export const sessionApiOrigin = (): string => getBaseUrl() || window.location.origin

/**
 * Why the sign-in screen is showing to somebody who did not just sign out.
 * `device-signed-out`: this device was signed out, and a session that was
 * still saved here afterwards was not resumed. The rest name the request-
 * admission refusal that ended the session (useAdmissionRecovery.ts):
 * `access-unverified` — UnlikeOtherAI could not confirm the person's access,
 * even after one renewal; `access-deactivated` — their membership of the
 * organisation is deactivated; `membership-ended` — UnlikeOtherAI no longer
 * holds them in it.
 */
export type SignedOutReason =
  | 'access-deactivated'
  | 'access-unverified'
  | 'device-signed-out'
  | 'membership-ended'

/**
 * Only an account or organisation block needs an explanation on the sign-in
 * screen and an account chooser. Routine session expiry (`access-unverified`)
 * and a signed-out device (`device-signed-out`) land cleanly on sign-in.
 */
export type AccountBlockedReason = 'access-deactivated' | 'membership-ended'

export const isAccountBlockedReason = (
  reason: SignedOutReason | null,
): reason is AccountBlockedReason =>
  reason === 'access-deactivated' || reason === 'membership-ended'

const REFUSAL_REASONS: Record<AdmissionRefusalCode, SignedOutReason> = {
  ACCOUNT_DEACTIVATED: 'access-deactivated',
  ORGANIZATION_MEMBERSHIP_REQUIRED: 'membership-ended',
  UOA_ACCESS_REVOKED: 'access-unverified',
  UOA_SELECTED_TEAM_REQUIRED: 'access-unverified',
}

export const signedOutReasonForRefusal = (code: AdmissionRefusalCode): SignedOutReason =>
  REFUSAL_REASONS[code]

export type StartupSession = {
  accountSlot: string | null
  /** The snapshot an `authenticated` startup paints from; null otherwise. */
  me: MeResponse | null
  mode: StoredTokenMode
  sessionState: Extract<AuthSessionState, 'authenticated' | 'loading' | 'unauthenticated'>
  signedOutReason: SignedOutReason | null
  token: string | null
}

/**
 * What a provider mount starts from.
 *
 * Ordinarily that is the stored bearer and `loading`, which the startup
 * restore then settles. Behind the terminal fence (ambient-refresh-gate.ts)
 * there is no restore to wait for — the fence refuses it — so the mount is
 * signed out from its first render. Leaving it on `loading` is what kept the
 * shell on "Loading team…" for good: nothing was ever going to answer.
 *
 * A bearer found beside the fence is not resumed either. The fence means this
 * device's last sign-out has not been followed by an explicit sign-in, and
 * only that reopens it (`applyExplicitSignIn`); a session that cannot renew is
 * not one to hand back. The person is told why they are being asked again,
 * and the sign-in screen still offers the accounts this device holds.
 *
 * A return visit with a renewable bearer whose `exp` can be read, and a
 * snapshot written for exactly that bearer, slot and origin, starts
 * `authenticated` on that snapshot: the shell paints at once. Behind it the
 * startup restore re-reads `/api/auth/me` for a fresh bearer, or — for one
 * that has expired or is inside the renewal leeway — renews it through the
 * coordinator, while every data request waits on that one renewal
 * (`renewExpiredBearer`) and then runs with the new bearer. The server's
 * answer replaces the snapshot, or a refusal withholds it. An imported
 * bearer, an opaque one and one behind the fence never paint from a snapshot.
 */
export const resolveStartupSession = (stored: {
  accountSlot: string | null
  fenced: boolean
  mode: StoredTokenMode
  nowMs?: number
  readSnapshot?: (token: string) => MeResponse | null
  token: string | null
}): StartupSession => {
  if (stored.fenced) {
    return {
      accountSlot: stored.accountSlot,
      me: null,
      mode: 'renewable',
      sessionState: 'unauthenticated',
      signedOutReason: stored.token ? 'device-signed-out' : null,
      token: null,
    }
  }
  const me = stored.token && stored.mode === 'renewable'
    && accessTokenTiming(stored.token, stored.nowMs) !== 'unknown'
    ? stored.readSnapshot?.(stored.token) ?? null
    : null
  return {
    accountSlot: stored.accountSlot,
    me,
    mode: stored.mode,
    sessionState: me ? 'authenticated' : 'loading',
    signedOutReason: null,
    token: stored.token,
  }
}

/** Reads storage and writes nothing, so a state initializer may call it twice. */
export const readStartupSession = (): StartupSession => {
  if (typeof window !== 'undefined' && readIncomingTenantSession(window.location?.href)) {
    return { accountSlot: null, me: null, mode: 'renewable', sessionState: 'loading', signedOutReason: null, token: null }
  }
  const accountSlot = loadStoredAccountSlot()
  return resolveStartupSession({
    accountSlot,
    fenced: isAmbientRefreshBlocked(),
    mode: loadStoredTokenMode(),
    readSnapshot: (token) => readSessionSnapshot({ accountSlot, apiOrigin: sessionApiOrigin(), token }),
    token: loadStoredToken(),
  })
}

/**
 * What `applySession` does for a payload, done for a startup that paints from
 * its snapshot, so the first render's content generation is that session's.
 * Idempotent: React may call the state initializer that runs it twice.
 */
export const activateStartupSession = (startup: StartupSession): StartupSession => {
  if (startup.me) {
    activateTeamContent({
      apiOrigin: sessionApiOrigin(), userId: startup.me.user.id,
      organizationId: startup.me.context.organizationId, teamId: startup.me.context.teamId,
    })
    setActiveWebPushUser(startup.me.user.id)
  }
  return startup
}
