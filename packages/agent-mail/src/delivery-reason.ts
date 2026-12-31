import type { MailDeliveryReason } from '@nessie/schemas'

import { SmtpError } from './smtp.js'

/**
 * Why a message did not arrive, from its RFC 3463 status. The sentence a server
 * writes beside the status is never consulted: it is any server's wording, in
 * any language.
 */
export const mailReasonFromStatus = (status: string | null | undefined): MailDeliveryReason => {
  const [kind, subject, detail] = status?.split('.') ?? []
  const about = `${subject}.${detail}`
  if (['1.1', '1.3', '1.6', '2.1'].includes(about)) return 'address_not_found'
  // `1.10` is a domain that publishes it takes no mail (RFC 7505); `4.4` one that could not be routed to.
  if (['1.2', '1.10', '4.4'].includes(about)) return kind === '4' ? 'gave_up' : 'domain_not_found'
  if (about === '2.2') return 'mailbox_full'
  if (about === '2.3' || about === '3.4') return 'message_too_large'
  // `1.7` and `1.8` are the sender's own address refused.
  if (subject === '7' || about === '1.7' || about === '1.8') return 'blocked'
  // A report that gives up on a temporary status, or on a delivery time that ran out (`5.4.7`).
  return kind === '4' || about === '4.7' ? 'gave_up' : 'refused'
}

const MAX_REPLY_CHARS = 500

/** Why the sending mailbox's own server did not take a message, and its answer as it wrote it. */
export const mailReasonFromSendFailure = (
  error: unknown,
): { reason: MailDeliveryReason; detail: string | null } => {
  if (error instanceof SmtpError) {
    const detail = error.reply?.slice(0, MAX_REPLY_CHARS) ?? null
    if (error.kind === 'auth') return { detail, reason: 'sign_in' }
    if (error.kind === 'size') return { detail, reason: 'message_too_large' }
    // A temporary refusal is the server not taking mail now, whatever it says about why.
    if (error.code === null || error.code < 500) return { detail, reason: 'server_unreachable' }
    return { detail, reason: mailReasonFromStatus(error.enhanced) }
  }
  return { detail: null, reason: 'server_unreachable' }
}
