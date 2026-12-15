import type { FastifyReply } from 'fastify'

import { sendApiError } from '../../lib/api.js'
import { ContactActionError } from '../../services/comms/contacts/errors.js'

export const sendContactActionError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof ContactActionError)) return false
  sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
  return true
}
