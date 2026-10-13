import type { UoaSessionIdentity } from '@nessie/schemas'
import {
  readUoaOrganizationRoleContext,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  type UoaRosterDeps,
} from '@nessie/team-admin'

import { mapUoaMemberRole } from './uoa-roles.js'

export type UoaRequestAuthorization =
  | { status: 'allowed'; role: string; teamRoles?: Record<string, string> }
  | { status: 'forbidden' }
  | { status: 'unavailable' }

/**
 * A local access JWT is not proof of current UOA membership. The signed
 * /org/me path rechecks credential epoch, organisation status and the active
 * team's membership before returning its live organisation role. Nothing is
 * persisted or reused across requests, including upstream failures; concurrent
 * requests of one session only share the read already in flight.
 */
export const authorizeUoaRequest = async (
  organizationId: string,
  identity: UoaSessionIdentity | undefined,
  deps: UoaRosterDeps = {},
): Promise<UoaRequestAuthorization> => {
  try {
    const current = await readUoaOrganizationRoleContext(organizationId, identity, deps)
    const role = mapUoaMemberRole(current.role)
    return role ? { status: 'allowed', role, teamRoles: current.teamRoles } : { status: 'forbidden' }
  } catch (error) {
    if (error instanceof UoaRosterUnavailableError) return { status: 'unavailable' }
    if (error instanceof UoaRosterRejectedError) {
      // UOA returns 400 when fetching the product's config JWT fails, and
      // production may omit the error code. Neither that integration failure
      // nor a timeout/rate limit proves this person's access was revoked.
      if ([400, 408, 429].includes(error.statusCode)) return { status: 'unavailable' }
      return { status: 'forbidden' }
    }
    if (error instanceof UoaRosterIdentityError) {
      return { status: 'forbidden' }
    }
    throw error
  }
}
