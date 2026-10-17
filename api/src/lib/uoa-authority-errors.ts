import type { FastifyReply } from 'fastify'
import { UoaEntitlementAuthorizationError } from '@nessie/runtime'
import {
  PreparedLiveTeamPeopleError,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
} from '@nessie/team-admin'
import { sendApiError } from './api.js'

/** Map only the known live-authority failures. Callers retain unknown errors as 500s. */
export const sendUoaAuthorityError = (reply: FastifyReply, error: unknown): boolean => {
  if (error instanceof UoaEntitlementAuthorizationError) {
    if (error.kind === 'unavailable') {
      reply.header('retry-after', '5')
      sendApiError(reply, 503, 'UOA_ENTITLEMENTS_UNAVAILABLE', 'Team access could not be checked. Try again shortly.')
    } else {
      sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'This team access is unavailable.')
    }
    return true
  }
  if (error instanceof UoaRosterUnavailableError) {
    reply.header('retry-after', '5')
    sendApiError(reply, 503, 'UOA_DIRECTORY_UNAVAILABLE', 'Team members could not be checked. Try again shortly.')
    return true
  }
  if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterRejectedError) {
    sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'This team access is unavailable.')
    return true
  }
  return false
}

export const sendPreparedLiveTeamPeopleError = (
  reply: FastifyReply,
  error: unknown,
  input: { missingCode: string; missingMessage: string; staleCode: string; staleMessage: string },
): boolean => {
  if (!(error instanceof PreparedLiveTeamPeopleError)) return false
  if (error.code === 'expired') {
    reply.header('retry-after', '5')
    sendApiError(reply, 503, 'UOA_AUTHORITY_UNAVAILABLE', 'Team access could not be confirmed in time. Try again shortly.')
    return true
  }
  const missing = error.code === 'target_missing'
  sendApiError(reply, missing ? 404 : 409,
    missing ? input.missingCode : input.staleCode,
    missing ? input.missingMessage : input.staleMessage)
  return true
}
