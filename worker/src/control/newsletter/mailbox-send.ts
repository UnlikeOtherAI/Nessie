import type { PrismaClient } from '@prisma/client'
import {
  MailDialError,
  MailWireError,
  SmtpError,
  classifySmtpRefusal,
  sendFromMailbox,
  type OutboundEmail,
} from '@nessie/agent-mail'
import {
  isCredentialRejection,
  mailboxConnectionTestFailure,
  mailboxDialOptions,
  markMailboxNeedsReauthorization,
} from '@nessie/team-admin'

import { NEWSLETTER_MAIL_READ_TIMEOUT_MS } from './pacing.js'
import type { NewsletterSender } from './sender.js'

/**
 * One transactional message through a team mailbox, as a public form's
 * emails are sent (docs/standards/newsletter-signup-forms.md → "The
 * confirmation email and the embed script"; docs/standards/contact-forms.md):
 * a signup's confirmation, a contact form's marketing confirmation and its
 * note to the team. Each is one message on one connection, its reads cut to
 * a mailbox's own deadline, and a failure read the same way for all of them.
 */

/** Hands the message to the mailbox's mail server. Tests keep it instead. */
export type MailboxMessageDeliver = (
  sender: NewsletterSender,
  email: Omit<OutboundEmail, 'fromAddress'>,
) => Promise<void>

export const deliverFromMailbox: MailboxMessageDeliver = async (sender, email) => {
  const dial = mailboxDialOptions()
  await sendFromMailbox(sender.endpoints, email, {
    ...dial, timeoutMs: Math.min(dial.timeoutMs, NEWSLETTER_MAIL_READ_TIMEOUT_MS),
  })
}

/** The domain a message id is made under: the mailbox's own. */
export const mailboxDomainOf = (address: string): string => address.split('@')[1]?.toLowerCase() || 'localhost'

/**
 * What a failed hand-over says. `later`: the mail server said "not now", the
 * connection failed, or the mailbox needs a person — try again. `refused`:
 * the recipient's server refused this address for good, and trying again
 * says the same. Null: not the mail's doing, and the job fails as itself.
 */
export const readMailboxFailure = async (
  prisma: PrismaClient,
  sender: NewsletterSender,
  error: unknown,
): Promise<'later' | 'refused' | null> => {
  if (isCredentialRejection(error)) {
    // As a test send does: a refused password marks the mailbox for reconnecting,
    // and nothing signs in with it until a person has.
    await markMailboxNeedsReauthorization(prisma, sender.connection.id, sender.connection)
    return 'later'
  }
  if (error instanceof SmtpError && error.code !== null && error.code >= 400 && error.code < 600) {
    // A 4yz is "not now" by definition. A 5yz is final only when it is the
    // answer to RCPT about the address; a refused sender, DATA or body is about
    // the mailbox or the moment (`classifySmtpRefusal`).
    return error.code < 500 || classifySmtpRefusal(error) === 'notNow' ? 'later' : 'refused'
  }
  if (error instanceof SmtpError || error instanceof MailDialError || error instanceof MailWireError
    || mailboxConnectionTestFailure(error) === 'server_unavailable') return 'later'
  return null
}
