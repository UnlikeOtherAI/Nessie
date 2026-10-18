import type { FastifyReply } from 'fastify'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { CallAuthorityError, TeamMembershipSnapshotError, UoaRosterIdentityError, UoaRosterRejectedError, UoaRosterUnavailableError } from '@nessie/team-admin'
import { sendApiError } from './api.js'

/** Display reads never turn an unavailable authority into a copied profile or a missing person. */
export const sendPersonDisplayError = (reply: FastifyReply, error: unknown): boolean => {
  if ((error instanceof CallAuthorityError || error instanceof TeamMembershipSnapshotError)
    && error.status === 'unavailable') {
    sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'Access is unavailable right now. Try again shortly.')
    return true
  }
  if (error instanceof CallAuthorityError || error instanceof TeamMembershipSnapshotError) {
    sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', 'Sign in again and select this team to continue.')
    return true
  }
  if (error instanceof UoaRosterUnavailableError || error instanceof UoaOrgRequestUnavailableError
    || (error instanceof UoaRosterRejectedError && error.statusCode === 429)) {
    sendApiError(reply, 503, 'UOA_PEOPLE_UNAVAILABLE', 'People are unavailable right now. Try again shortly.')
    return true
  }
  if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterRejectedError
    || error instanceof UoaOrgRequestRejectedError) {
    sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', 'Sign in again and select this team to continue.')
    return true
  }
  return false
}
