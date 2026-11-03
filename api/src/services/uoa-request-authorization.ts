import type { UoaSessionIdentity } from '@nessie/schemas'
import { isUoaAuthorizationUnavailableRejection, type UoaAuthorityFailure } from '@nessie/runtime'
import {
  readUoaOrganizationRoleContext,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  type UoaRosterDeps,
} from '@nessie/team-admin'

import { mapUoaMemberRole } from './uoa-roles.js'

export type UoaRequestAuthorization =
  | { status: 'allowed'; role: string; teamRoles?: Record<string, string>; externalTeamIds?: string[] }
  | { status: 'forbidden'; authorityFailure?: UoaAuthorityFailure }
  | { status: 'unavailable'; authorityFailure?: UoaAuthorityFailure }

/**
 * A local access JWT is not proof of current UOA membership. The signed
 * /org/me path rechecks credential epoch, organisation status and the active
 * team's membership before returning its live organisation role. This reader
 * itself persists and reuses nothing, including upstream failures; concurrent
 * callers of one session only share the read already in flight. Ordinary
 * request admission does not call it: the human admission's bounded verdict
 * (`request-admission.ts`) supplies those roles for up to its recheck window.
 * It decides organisation-purpose requests whose selected team that verdict
 * did not admit, session issuance, and voice/agent credentials.
 */
export const authorizeUoaRequest = async (
  organizationId: string,
  identity: UoaSessionIdentity | undefined,
  deps: UoaRosterDeps = {},
): Promise<UoaRequestAuthorization> => {
  try {
    const current = await readUoaOrganizationRoleContext(organizationId, identity, deps)
    const role = mapUoaMemberRole(current.role)
    return role ? { status: 'allowed', role, teamRoles: current.teamRoles,
      ...(current.teamIds ? { externalTeamIds: current.teamIds } : {}) } : { status: 'forbidden' }
  } catch (error) {
    if (error instanceof UoaRosterUnavailableError) return { status: 'unavailable',
      ...(error.authorityFailure ? { authorityFailure: error.authorityFailure } : {}) }
    if (error instanceof UoaRosterRejectedError) {
      // UOA returns 400 when fetching the product's config JWT fails, and
      // production may omit the error code. Neither that integration failure
      // nor a timeout/rate limit proves this person's access was revoked.
      return { status: isUoaAuthorizationUnavailableRejection(error) ? 'unavailable' : 'forbidden',
        authorityFailure: error.authorityFailure }
    }
    if (error instanceof UoaRosterIdentityError) {
      return { status: 'forbidden' }
    }
    throw error
  }
}
