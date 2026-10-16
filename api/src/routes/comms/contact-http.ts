import type { FastifyReply } from 'fastify'

import { sendApiError } from '../../lib/api.js'
import { ContactActionError } from '../../services/comms/contacts/errors.js'
import type { ContactStanding } from '../../services/comms/contacts/access.js'

/** Maps contact domain refusals to the established REST status and envelope. */
export const sendContactActionError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof ContactActionError)) return false
  sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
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
