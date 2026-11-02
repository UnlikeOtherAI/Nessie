import type { SmtpError } from './smtp.js'

/**
 * What a server's "no" to one message is about, read from where in the
 * conversation it came, its reply code and its RFC 3463 status — never from
 * the sentence beside them, which is the server's to word in any language.
 *
 * A sender of many messages needs the difference: one address that does not
 * exist must not stop the rest, and a sender who has reached a limit must not
 * have every address after it written off as dead.
 */
export type SmtpRefusal =
  /** This address, for good, and the reply's status names the address or its mailbox as the reason. */
  | 'recipientGone'
  /** This address, for good by its code, with nothing saying it is the address rather than the sender. */
  | 'recipientRefused'
  /** This address, for now: its mailbox is full, busy or briefly out of reach. */
  | 'recipientUnavailable'
  /** Not now, or too many: nothing more from this sender for the moment. */
  | 'notNow'

/**
 * The statuses that say the address itself takes no mail: no such mailbox
 * (`5.1.1`), no such domain (`5.1.2`), not an address (`5.1.3`), moved
 * (`5.1.6`), a domain that accepts none (`5.1.10`, RFC 7505) and a mailbox
 * switched off (`5.2.1`). Only the registered ones: a provider's own detail
 * under the same subject can mean a sending limit.
 */
const ADDRESS_GONE: ReadonlySet<string> = new Set(['5.1.1', '5.1.2', '5.1.3', '5.1.6', '5.1.10', '5.2.1'])

/**
 * Whether an RFC 3463 status says the address itself takes no mail — the one
 * reading that justifies never writing to it again. A server's reply and a
 * delivery-status notification are held to the same list: a permanent status
 * of any other kind (`5.7.x` for a sender who fails authentication, `5.2.2`
 * for a full mailbox) is true of the message, not of the person.
 */
export const statusNamesDeadAddress = (status: string | null | undefined): boolean =>
  status != null && ADDRESS_GONE.has(status)

export const classifySmtpRefusal = (
  refusal: Pick<SmtpError, 'code' | 'enhanced' | 'stage'>,
): SmtpRefusal => {
  // Only the answer to RCPT TO is about a recipient. A refused sender, a
  // refused DATA and a refused body are about the sender, the message or the
  // moment, and the same would be said of the next address.
  if (refusal.stage !== 'rcpt' || refusal.code === null) return 'notNow'
  const [, subject, detail] = refusal.enhanced?.split('.') ?? []
  // `x.1.7` and `x.1.8` are the sender's own address refused, which servers
  // such as Postfix say in answer to RCPT TO — and say of every recipient.
  if (subject === '1' && (detail === '7' || detail === '8')) return 'notNow'
  if (refusal.code < 500) {
    // Subjects 1 and 2 are the address and its mailbox; RFC 5321's bare 450 is
    // "mailbox unavailable". Every other 4yz is the server's own state.
    const mailbox = subject === '1' || subject === '2' || (refusal.enhanced === null && refusal.code === 450)
    return mailbox ? 'recipientUnavailable' : 'notNow'
  }
  if (statusNamesDeadAddress(refusal.enhanced)) return 'recipientGone'
  // The mailbox exists and would not take this message: full, or too big for it.
  return subject === '2' ? 'recipientUnavailable' : 'recipientRefused'
}
