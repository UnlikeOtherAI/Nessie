import type { FastifyReply } from 'fastify'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { CommsSourceAuthorityError, CallAuthorityError, TeamMembershipSnapshotError, UoaRosterIdentityError, UoaRosterRejectedError, UoaRosterUnavailableError } from '@nessie/team-admin'
import { createApiFailure, sendApiError, type ApiFailure } from './api.js'

/** Display reads never turn an unavailable authority into a copied profile or a missing person. */
export const personDisplayFailureOf = (error: unknown): ApiFailure | null => {
  if (error instanceof CommsSourceAuthorityError) {
    return createApiFailure(error.status === 'unavailable' ? 503 : 403,
      error.status === 'unavailable' ? 'COMMS_SOURCE_UNAVAILABLE' : 'COMMS_SOURCE_REAUTHORIZATION_REQUIRED',
      error.status === 'unavailable' ? 'Channel access is unavailable right now. Try again shortly.'
        : 'Open the channel settings and save its access again.')
  }
  if ((error instanceof CallAuthorityError || error instanceof TeamMembershipSnapshotError)
    && error.status === 'unavailable') {
    return createApiFailure(503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'Access is unavailable right now. Try again shortly.')
  }
  if (error instanceof CallAuthorityError || error instanceof TeamMembershipSnapshotError) {
    return createApiFailure(403, 'UOA_SESSION_REQUIRED', 'Sign in again and select this team to continue.')
  }
  if (error instanceof UoaRosterUnavailableError || error instanceof UoaOrgRequestUnavailableError
    || (error instanceof UoaRosterRejectedError && error.statusCode === 429)) {
    return createApiFailure(503, 'UOA_PEOPLE_UNAVAILABLE', 'People are unavailable right now. Try again shortly.')
  }
  if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterRejectedError
    || error instanceof UoaOrgRequestRejectedError) {
    return createApiFailure(403, 'UOA_SESSION_REQUIRED', 'Sign in again and select this team to continue.')
  }
  return null
}

export const sendPersonDisplayError = (reply: FastifyReply, error: unknown): boolean => {
  const failure = personDisplayFailureOf(error)
  if (!failure) return false
  sendApiError(reply, failure.status, failure.code, failure.message, failure.field, failure.details)
  return true
}
