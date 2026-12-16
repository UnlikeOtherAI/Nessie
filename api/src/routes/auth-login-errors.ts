import type { FastifyReply, FastifyRequest } from 'fastify'
import { captureApiFault } from '../lib/api-faults.js'
import { sendApiError } from '../lib/api.js'
import { AuthExchangeRejectedError } from '../services/auth-exchange-error.js'
import { UoaSubjectConflictError } from '../services/team-principal.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import { UoaUnrecognizedRoleError } from '../services/uoa-roles.js'
import { UoaTeamSessionError } from '../services/uoa-team-session.js'

export const replyToExternalLoginError = (request: FastifyRequest, reply: FastifyReply, error: unknown) => {
  if (error instanceof UoaTeamSessionError) {
    // Only INTERACTION_REQUIRED and an ended sign-in send the person to the browser.
    sendApiError(reply, error.status, error.code, 'The team could not be opened from this sign-in.')
    return reply
  }
  if (error instanceof UoaBillingError && error.statusCode !== 401) {
    const denied = error.code === 'UOA_BILLING_FORBIDDEN'
    sendApiError(
      reply, denied ? 403 : 503,
      denied ? 'SERVICE_ACCESS_DENIED' : 'SERVICE_ACCESS_UNAVAILABLE',
      denied ? 'Team access was not granted.' : 'Team access cannot be verified right now.',
    )
    return reply
  }
  if (error instanceof UoaSubjectConflictError) {
    // Identity conflict: the asserted email belongs to a Nessie account
    // bound to a different UOA subject. Fail closed — never take the
    // account over, never create a duplicate. Operator resolution only.
    sendApiError(reply, 409, 'UOA_IDENTITY_CONFLICT', error.message)
    return reply
  }
  if (error instanceof UoaUnrecognizedRoleError) {
    // UOA claimed a role this deployment does not model. There is no
    // local membership row that grants nothing, so the only fail-closed
    // answer is no session at all — never a coerced `member`.
    sendApiError(reply, 403, 'UOA_ROLE_UNRECOGNIZED', error.message)
    return reply
  }
  if (error instanceof UoaBillingError) {
    const statusCode = error.upstream?.statusCode === 429 ? 429 : error.statusCode
    captureApiFault(error.cause ?? error, 'auth_login', 'billing_access_check_failed', request, statusCode)
  } else if (!(error instanceof AuthExchangeRejectedError)) {
    captureApiFault(error, 'auth_login', 'external_auth_failed', request)
  }
  sendApiError(
    reply,
    401,
    'EXTERNAL_AUTH_FAILED',
    error instanceof Error ? error.message : 'External authentication failed',
  )
  return reply
}
