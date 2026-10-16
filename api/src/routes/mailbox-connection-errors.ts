import { MailboxConnectionError } from '@nessie/team-admin'
import { sendApiError } from '../lib/api.js'

const STATUS_BY_REFUSAL: Record<string, number> = {
  address_taken: 409, agent_not_found: 404, connection_not_found: 404,
  credential_rejected: 400, invalid_certificate: 400, invalid_address: 400,
  not_permitted: 403, server_unavailable: 503, team_not_found: 404, test_failed: 400,
}

/** Shared HTTP envelope for the mailbox connection domain's typed refusal. */
export const sendMailboxConnectionRefusal = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
): boolean => {
  if (!(error instanceof MailboxConnectionError)) return false
  sendApiError(reply, STATUS_BY_REFUSAL[error.refusal] ?? 400, error.refusal.toUpperCase(),
    error.message, undefined, error.diagnosis)
  return true
}
