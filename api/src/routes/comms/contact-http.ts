import type { FastifyReply } from 'fastify'

import { sendApiError } from '../../lib/api.js'
import { ContactActionError, type ContactActionCode } from '../../services/comms/contacts/errors.js'
import type { ContactStanding } from '../../services/comms/contacts/access.js'

/** Maps contact domain refusals to the established REST status and envelope. */
const statusByContactCode: Record<ContactActionCode, number> = {
  CONTACT_AGENT_FORBIDDEN: 403,
  CONTACT_ASSIGNMENT_CHANGED: 409,
  CONTACT_ASSIGNMENT_CONFLICT: 409,
  CONTACT_CHANGED: 409,
  CONTACT_FORBIDDEN: 403,
  CONTACT_LAST_IDENTITY: 409,
  CONTACT_LIST_LIMIT: 409,
  CONTACT_LIST_NAME_TAKEN: 409,
  CONTACT_LIST_NOT_FOUND: 404,
  CONTACT_MERGED: 409,
  CONTACT_NOT_FOUND: 404,
  CONTACT_REQUEST_REUSED: 409,
  CONTACT_SCOPE_MISMATCH: 409,
  CONTACT_TARGET_AMBIGUOUS: 409,
  CRM_AUTHORITY_CHANGED: 409,
  CRM_CHOICE_REQUIRED: 400,
  CRM_SCOPE_NOT_FOUND: 404,
  CRM_UNAVAILABLE: 409,
  CUSTOMER_NOT_FOUND: 404,
  MERGE_ALREADY_UNMERGED: 409,
  NOT_FOUND: 404,
  SUGGESTION_NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
}

export const sendContactActionError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof ContactActionError)) return false
  sendApiError(reply, statusByContactCode[error.code], error.code, error.message, undefined, error.details)
  return true
}

/** 403 naming the endpoints the caller would need to manage. */
export const sendContactForbidden = (reply: FastifyReply, standing: ContactStanding) =>
  sendApiError(
    reply, 403, 'CONTACT_FORBIDDEN',
    standing.missing.length > 0
      ? `Only a manager of ${standing.missing.map((endpoint) => endpoint.label).join(', ')} can change this contact.`
      : 'Only a manager of the contact’s channels can change this contact.',
    undefined,
    { endpoints: standing.missing },
  )
