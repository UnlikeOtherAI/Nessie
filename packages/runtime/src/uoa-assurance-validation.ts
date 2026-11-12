import type { UoaSessionIdentity } from '@nessie/schemas'
import { signUoaSubjectAssertion, type UoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { resolveUoaAssuranceReference } from './uoa-assurance-custody.js'
import { isUoaAuthorizationUnavailableRejection, requestUoaOrganization,
  UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError,
  type UoaOrgRequestDeps } from './uoa-org-request.js'

export type UoaAssuranceDecision =
  | { status: 'allowed'; assuranceId: string; expiresAt: Date; recheckBy: Date;
    policyGeneration: number; method: 'independent' | 'sso' | 'recovery'; connectionId?: string }
  | { status: 'denied'; interactionRequired: boolean }
  | { status: 'unavailable' }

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
    const expiresAt = new Date(typeof row?.expires_at === 'string' ? row.expires_at : '')
    const recheckBy = new Date(typeof row?.recheck_by === 'string' ? row.recheck_by : '')
    const now = Date.now()
    if (row?.ok !== true || row.active !== true || typeof row.assurance_id !== 'string'
      || !row.assurance_id || !Number.isSafeInteger(row.policy_generation)
      || Number(row.policy_generation) < 0 || !['independent', 'sso', 'recovery'].includes(String(row.method))
      || !Number.isFinite(expiresAt.getTime()) || !Number.isFinite(recheckBy.getTime())
      || expiresAt.getTime() <= now || recheckBy.getTime() <= now || recheckBy > expiresAt) {
      return { status: 'denied', interactionRequired: false }
    }
    return { status: 'allowed', assuranceId: row.assurance_id, expiresAt,
      // A caller cannot turn an authoritative deadline into a sliding cache TTL.
      recheckBy: new Date(Math.min(recheckBy.getTime(), now + 60_000)),
      policyGeneration: Number(row.policy_generation), method: row.method as 'independent' | 'sso' | 'recovery',
      ...(typeof row.connection_id === 'string' ? { connectionId: row.connection_id } : {}),
    }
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
