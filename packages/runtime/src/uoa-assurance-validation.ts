import type { UoaSessionIdentity } from '@nessie/schemas'
import { signUoaSubjectAssertion, type UoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { resolveUoaAssuranceReference } from './uoa-assurance-custody.js'
import { isUoaAuthorizationUnavailableRejection, requestUoaOrganization, UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError, type UoaOrgRequestDeps } from './uoa-org-request.js'

/**
 * The longest a UOA answer about a person may be reused: UOA's own `recheck_by`
 * ceiling. Local revocation still refuses at once (custody is read on every use),
 * and a UOA change signal drops held answers in every process.
 */
export const UOA_DECISION_MAX_AGE_MS = 30 * 60_000

export type UoaAssuranceDecision =
  | { status: 'allowed'; assuranceId: string; expiresAt: Date; recheckBy: Date;
    policyGeneration: number; method: 'independent' | 'sso' | 'recovery'; connectionId?: string }
  | { status: 'denied'; interactionRequired: boolean }
  | { status: 'unavailable' }

/**
 * Read UOA's statement about one validated proof: the body of
 * `POST /org/assurance/validate`, or the `assurance` object of `GET /org/me`,
 * which UOA builds with the same function. Anything short of a complete,
 * active, unexpired statement is a denial.
 */
const readAssuranceAnswer = (row: Record<string, unknown> | undefined, now: number): UoaAssuranceDecision => {
  const expiresAt = new Date(typeof row?.expires_at === 'string' ? row.expires_at : '')
  const recheckBy = new Date(typeof row?.recheck_by === 'string' ? row.recheck_by : '')
  if (row?.active !== true || typeof row.assurance_id !== 'string'
    || !row.assurance_id || !Number.isSafeInteger(row.policy_generation)
    || Number(row.policy_generation) < 0 || !['independent', 'sso', 'recovery'].includes(String(row.method))
    || !Number.isFinite(expiresAt.getTime()) || !Number.isFinite(recheckBy.getTime())
    || expiresAt.getTime() <= now || recheckBy.getTime() <= now || recheckBy > expiresAt) {
    return { status: 'denied', interactionRequired: false }
  }
  return { status: 'allowed', assuranceId: row.assurance_id, expiresAt,
    // A caller cannot turn an authoritative deadline into a sliding cache TTL.
    recheckBy: new Date(Math.min(recheckBy.getTime(), now + UOA_DECISION_MAX_AGE_MS)),
    policyGeneration: Number(row.policy_generation), method: row.method as 'independent' | 'sso' | 'recovery',
    ...(typeof row.connection_id === 'string' ? { connectionId: row.connection_id } : {}),
  }
}

/**
 * The proof `GET /org/me` reports having validated, when it reports one for
 * exactly this identity's organisation and team. `/org/me` validates the proof
 * its assertion carries inside its own transaction; a UOA that also says what
 * it validated has answered `validateUoaAssurance`'s question in the same
 * read. `undefined` means the read said nothing usable: ask the validate route.
 */
export const assuranceReportedByOrgMe = (
  payload: unknown, identity: Pick<UoaSessionIdentity, 'organizationId' | 'teamId'>,
): UoaAssuranceDecision | undefined => {
  const body = payload && typeof payload === 'object' ? payload as Record<string, unknown> : undefined
  const row = body?.assurance && typeof body.assurance === 'object'
    ? body.assurance as Record<string, unknown> : undefined
  if (!row || row.org_id !== identity.organizationId || row.team_id !== identity.teamId) return undefined
  const decision = readAssuranceAnswer(row, Date.now())
  return decision.status === 'allowed' ? decision : undefined
}

/** One fresh exact-scope admission. No refresh, cache renewal or invented presence. */
export const validateUoaAssurance = async (
  settings: UoaDelegatedIdentitySettings, identity: UoaSessionIdentity,
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'> = {},
): Promise<UoaAssuranceDecision> => {
  if (identity.tokenVersion === null || !identity.assuranceCredentialId) {
    return { status: 'denied', interactionRequired: true }
  }
  const scoped = { ...identity, tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain }
  try {
    const reference = await resolveUoaAssuranceReference(scoped, deps.assuranceResolver ?? settings.assuranceResolver)
    if (!reference) return { status: 'denied', interactionRequired: true }
    // The assertion carries the reference just resolved; custody is not read a second time.
    const payload = await requestUoaOrganization(settings, '/org/assurance/validate', {
      method: 'POST', body: { assurance_ref: reference, org_id: identity.organizationId, team_id: identity.teamId },
    }, { ...deps, subjectAssertion: signUoaSubjectAssertion(settings, scoped, `${settings.authBaseUrl}/org`, reference) })
    const row = payload && typeof payload === 'object' ? payload as Record<string, unknown> : undefined
    return row?.ok === true ? readAssuranceAnswer(row, Date.now()) : { status: 'denied', interactionRequired: false }
  } catch (error) {
    if (error instanceof UoaOrgRequestUnavailableError) return { status: 'unavailable' }
    if (error instanceof UoaOrgRequestRejectedError) {
      if (isUoaAuthorizationUnavailableRejection(error)) return { status: 'unavailable' }
      return { status: 'denied',
        interactionRequired: error.upstreamCode === 'SSO_TEAM_REAUTH_REQUIRED' || error.statusCode === 401 }
    }
    throw error
  }
}
