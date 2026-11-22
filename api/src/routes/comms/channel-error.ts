import type { FastifyReply } from 'fastify'
import { CommsMetaConnectionError } from '@nessie/team-admin'
import { sendApiError } from '../../lib/api.js'
import { CommsChannelError } from '../../services/comms/channel-error.js'

export const sendCommsChannelError = (reply: FastifyReply, error: unknown) => {
  if (error instanceof CommsChannelError) {
    return sendApiError(reply, error.status, error.code, error.message, error.field, error.details)
  }
  if (error instanceof CommsMetaConnectionError) {
    return sendApiError(reply, error.status, error.code, error.message, undefined,
      error.accounts.length ? { accounts: error.accounts } : undefined)
  }
  throw error
}
