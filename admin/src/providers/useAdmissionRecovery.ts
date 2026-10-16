import { useMemo } from 'react'
import { createAdmissionRecovery, type AdmissionRecovery } from '@nessie/client-core'
import type { SessionCredentialSnapshot } from '../lib/imported-session-policy'
import { signedOutReasonForRefusal, type SignedOutReason } from './session-startup'

type UseAdmissionRecoveryInput = {
  /** Ends the session only while `expectedToken` is still the current bearer. */
  clearSessionIfCurrent: (expectedToken: string) => Promise<void>
  readSessionCredential: () => SessionCredentialSnapshot
  refreshAccessToken: (expected?: SessionCredentialSnapshot) => Promise<string | null>
  setSignedOutReason: (reason: SignedOutReason | null) => void
  withholdSelectedContext: (expectedToken: string | null) => Promise<void>
}

/**
 * What this tab does when the API's request admission refuses its bearer — a
 * refusal that, unanswered, failed every call silently until a reload.
 * `createAdmissionRecovery` decides (one renewal for UnlikeOtherAI's live
 * check, final otherwise); this hook supplies the session coordinator's own
 * renewal and, for a refusal that stands, ends the session with its reason, so
 * the sign-in screen can say why and offer the ways back in. The API client
 * and the startup `/api/auth/me` both answer through it.
 */
export const useAdmissionRecovery = ({
  clearSessionIfCurrent,
  readSessionCredential,
  refreshAccessToken,
  setSignedOutReason,
  withholdSelectedContext,
}: UseAdmissionRecoveryInput): AdmissionRecovery => useMemo(() => createAdmissionRecovery({
  current: () => {
    const { mode, token } = readSessionCredential()
    return { renewable: mode === 'renewable', token }
  },
  renew: async (refusal) => {
    if (refusal.code === 'UOA_SELECTED_TEAM_REQUIRED') await withholdSelectedContext(refusal.token)
    return refreshAccessToken({ mode: readSessionCredential().mode, token: refusal.token })
  },
  refuse: async (refusal) => {
    const current = readSessionCredential().token
    // A newer session than the refused bearer is not this refusal's to end.
    if (current !== null && current !== refusal.token) return
    setSignedOutReason(signedOutReasonForRefusal(refusal.code))
    // A renewal the server refused has already cleared the session.
    if (current !== null) await clearSessionIfCurrent(current)
  },
}), [clearSessionIfCurrent, readSessionCredential, refreshAccessToken, setSignedOutReason, withholdSelectedContext])
