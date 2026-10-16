/**
 * The refusals the API's request admission answers before any route runs
 * (`api/src/services/request-admission.ts`). Admission judges the bearer, not
 * the request, so one of these speaks for every call the same bearer makes:
 * left alone, the whole app fails silently until a reload.
 *
 * - `UOA_ACCESS_REVOKED` — UnlikeOtherAI refused the live check of the
 *   bearer's UOA identity. A renewal re-binds the session with UnlikeOtherAI
 *   (and an identity it no longer verifies ends the sign-in server-side), so
 *   exactly one is tried.
 * - `ACCOUNT_DEACTIVATED` / `ORGANIZATION_MEMBERSHIP_REQUIRED` — Nessie's own
 *   membership of the bearer's organisation refuses it. A renewal would ask
 *   that same membership, and for a UOA sign-in a binding that fails revokes
 *   the sign-in outright, so none is tried: the person is told instead.
 *
 * `UOA_AUTHORIZATION_UNAVAILABLE` (503) is an outage, not a refusal, and stays
 * an ordinary retryable error.
 */
export const ADMISSION_REFUSAL_CODES = [
  'UOA_ACCESS_REVOKED',
  'UOA_SELECTED_TEAM_REQUIRED',
  'ACCOUNT_DEACTIVATED',
  'ORGANIZATION_MEMBERSHIP_REQUIRED',
] as const

export type AdmissionRefusalCode = (typeof ADMISSION_REFUSAL_CODES)[number]

/** A refusal of one exact bearer — `null` when the request carried none. */
export type AdmissionRefusal = {
  code: AdmissionRefusalCode
  token: string | null
}

/**
 * How a client answers admission. `refused` resolves the renewed bearer to
 * retry a refused request with once, or null when the refusal stands (the
 * session has then been ended with its reason). `admitted` is told the bearer
 * of every request the API answered successfully.
 */
export type AdmissionRecovery = {
  admitted: (token: string | null) => void
  refused: (refusal: AdmissionRefusal) => Promise<string | null>
}

export const isAdmissionRefusal = (
  status: number,
  code: string | undefined,
): code is AdmissionRefusalCode =>
  status === 403 && (ADMISSION_REFUSAL_CODES as readonly string[]).includes(code ?? '')

/** Only UnlikeOtherAI's live check is asked again by a renewal. */
export const isRenewableAdmissionRefusal = (code: AdmissionRefusalCode): boolean =>
  code === 'UOA_ACCESS_REVOKED' || code === 'UOA_SELECTED_TEAM_REQUIRED'

/**
 * The one rule every surface that meets a refusal follows — an API call, the
 * startup `/api/auth/me`: a renewable refusal gets exactly one renewal, and a
 * bearer that renewal minted is not renewed for a refusal until the API has
 * admitted it; anything else is final, and `refuse` ends the session with the
 * code that says why.
 *
 * `renew` must be the session coordinator's own refresh, so the refusals of
 * many concurrent calls join one renewal of the single-use refresh cookie
 * rather than racing it. It resolves null when the session could not be
 * renewed — the coordinator has then already cleared it — and a renewal that
 * throws (an outage) leaves the session untouched for the next call to retry.
 *
 * A refusal of a bearer the tab has already replaced is not about the current
 * session: its request retries once with the current renewable bearer, and
 * nothing is renewed or ended. A request already in flight when the renewal
 * landed would otherwise fail, and so would its retry, which reuses the
 * client that issued it.
 */
export const createAdmissionRecovery = (input: {
  /** The bearer this tab holds now, and whether it may be handed to a retry. */
  current: () => { renewable: boolean; token: string | null }
  refuse: (refusal: AdmissionRefusal) => Promise<void> | void
  renew: (refusal: AdmissionRefusal) => Promise<string | null>
}): AdmissionRecovery => {
  // The bearer the last renewal minted, until the API admits it. Concurrent
  // refusals of the bearer it replaced all join that renewal and record the
  // same token; a refusal of it before then is the answer to the renewal,
  // never a reason for another. Once admitted, a later refusal is a new one.
  let onProbation: string | null = null

  return {
    admitted: (token) => {
      if (token !== null && token === onProbation) onProbation = null
    },
    refused: async (refusal) => {
      const current = input.current()
      if (refusal.token !== current.token) return current.renewable ? current.token : null
      if (
        isRenewableAdmissionRefusal(refusal.code)
        && refusal.token !== null
        && refusal.token !== onProbation
      ) {
        const renewed = await input.renew(refusal)
        if (renewed) {
          onProbation = renewed
          return renewed
        }
      }
      await input.refuse(refusal)
      return null
    },
  }
}
