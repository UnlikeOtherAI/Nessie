import type { AdmissionRefusalCode, AuthSessionState } from '@nessie/client-core'
import {
  loadStoredAccountSlot,
  loadStoredToken,
  loadStoredTokenMode,
  type StoredTokenMode,
} from '../lib/storage'
import { isAmbientRefreshBlocked } from './ambient-refresh-gate'
import { readIncomingTenantSession } from '../lib/tenant-session-handoff'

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
  mode: StoredTokenMode
  sessionState: Extract<AuthSessionState, 'loading' | 'unauthenticated'>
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
 */
export const resolveStartupSession = (stored: {
  accountSlot: string | null
  fenced: boolean
  mode: StoredTokenMode
  token: string | null
}): StartupSession => stored.fenced
  ? {
      accountSlot: stored.accountSlot,
      mode: 'renewable',
      sessionState: 'unauthenticated',
      signedOutReason: stored.token ? 'device-signed-out' : null,
      token: null,
    }
  : {
      accountSlot: stored.accountSlot,
      mode: stored.mode,
      sessionState: 'loading',
      signedOutReason: null,
      token: stored.token,
    }

/** Reads storage and writes nothing, so a state initializer may call it twice. */
export const readStartupSession = (): StartupSession => typeof window !== 'undefined'
  && readIncomingTenantSession(window.location?.href)
  ? { accountSlot: null, mode: 'renewable', sessionState: 'loading', signedOutReason: null, token: null }
  : resolveStartupSession({
  accountSlot: loadStoredAccountSlot(),
  fenced: isAmbientRefreshBlocked(),
  mode: loadStoredTokenMode(),
  token: loadStoredToken(),
})
