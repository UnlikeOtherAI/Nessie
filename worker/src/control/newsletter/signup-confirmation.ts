import { Prisma, type PrismaClient } from '@prisma/client'
import {
  MailDialError,
  MailWireError,
  SmtpError,
  classifySmtpRefusal,
  normalizeOutboundAddress,
  sendFromMailbox,
  type OutboundEmail,
} from '@nessie/agent-mail'
import { QueueRetryAfterError, type EncryptionKeyRingInput } from '@nessie/runtime'
import {
  NEWSLETTER_SIGNUP_PUBLIC_PATHS,
  UiLanguageSchema,
  renderNewsletterSignupConfirmationEmail,
  type NewsletterSignupConfirmationJob,
} from '@nessie/schemas'
import {
  isCredentialRejection,
  issueNewsletterSignupToken,
  mailboxConnectionTestFailure,
  mailboxDialOptions,
  markMailboxNeedsReauthorization,
} from '@nessie/team-admin'

import {
  NEWSLETTER_MAIL_READ_TIMEOUT_MS,
  SIGNUP_CONFIRMATION_STALE_CLAIM_MS,
  signupConfirmationRetryMs,
} from './pacing.js'
import { resolveNewsletterSender, type NewsletterSender } from './sender.js'

/**
 * One `newsletter.signup-confirmation` job: the email that asks the person who
 * filled a signup form to confirm their address, through the form's own
 * mailbox (docs/standards/newsletter.md → "Signup forms").
 *
 * It is one transactional email, so it carries one link and nothing else: no
 * open pixel, no counted links, no `List-Unsubscribe`. The row is claimed
 * (`claimed_at`) before the message is handed over and released after, so two
 * workers never send it at once; an accepted message stamps
 * `confirmation_sent_at`, and a job that finds an email accepted since it fell
 * due sends nothing — a lost acknowledgement does not send it twice.
 */

/** Hands the message to the mailbox's mail server. Tests keep it instead. */
export type SignupConfirmationDeliver = (
  sender: NewsletterSender,
  email: Omit<OutboundEmail, 'fromAddress'>,
) => Promise<void>

export type SignupConfirmationDeps = {
  prisma: PrismaClient
  encryptionSecret: EncryptionKeyRingInput
  /** Read per job: a deployment that cannot build the link fails the job before anything is claimed. */
  origins: () => { admin: string; api: string }
  /** Signs the confirmation link: the secret the public confirm route verifies with. */
  secret: string
  deliver?: SignupConfirmationDeliver
}

/** The queue's own record of this try: which one it is, and since when the job has been due. */
export type SignupConfirmationRun = { attempt: number; enqueuedAt: string }

const deliverFromMailbox: SignupConfirmationDeliver = async (sender, email) => {
  const dial = mailboxDialOptions()
  await sendFromMailbox(sender.endpoints, email, {
    ...dial, timeoutMs: Math.min(dial.timeoutMs, NEWSLETTER_MAIL_READ_TIMEOUT_MS),
  })
}

const domainOf = (address: string): string => address.split('@')[1]?.toLowerCase() || 'localhost'

/**
 * What a failed hand-over says. `later`: the mail server said "not now", the
 * connection failed, or the mailbox needs a person — try again. `refused`:
 * the recipient's server refused this address for good, and trying again
 * says the same. Null: not the mail's doing, and the job fails as itself.
 */
const readFailure = async (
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

/**
 * Again later, by the queue's own count of tries; once a day of trying is
 * spent the signup is left pending, unclaimed, for a new submit or a resend.
 */
const tryAgainLater = (signupId: string, run: SignupConfirmationRun, reason: string): void => {
  const waitMs = signupConfirmationRetryMs(run.attempt)
  if (waitMs === null) {
    console.warn(`[worker.newsletter] signup ${signupId}: no confirmation email after a day of trying (${reason})`)
    return
  }
  throw new QueueRetryAfterError('The signup confirmation email could not be handed over.', waitMs, {
    reason: `newsletter_signup_${reason}`,
  })
}

/**
 * The claim, in one statement: still pending, not behind a resend, no email
 * accepted since this job fell due, and nobody else's claim — or one so old
 * its worker is gone. Answers `claimed_at` exactly as Postgres wrote it.
 */
const claimSignup = async (
  prisma: PrismaClient,
  job: NewsletterSignupConfirmationJob,
  run: SignupConfirmationRun,
): Promise<string | null> => {
  const rows = await prisma.$queryRaw<Array<{ claimedAt: string }>>(Prisma.sql`
    UPDATE newsletter_signups SET claimed_at = now()
    WHERE id = ${job.signupId}::uuid AND state = 'pending' AND confirmation_count <= ${job.count}
      AND (confirmation_sent_at IS NULL OR confirmation_sent_at < ${run.enqueuedAt}::timestamptz)
      AND (claimed_at IS NULL OR claimed_at < now() - (${SIGNUP_CONFIRMATION_STALE_CLAIM_MS} * interval '1 millisecond'))
    RETURNING claimed_at::text AS "claimedAt"
  `)
  return rows[0]?.claimedAt ?? null
}

/** How long another worker's live claim has left, or null when no live claim is what stopped this one. */
const otherClaimLeftMs = async (prisma: PrismaClient, signupId: string): Promise<number | null> => {
  const [row] = await prisma.$queryRaw<Array<{ ms: number }>>(Prisma.sql`
    SELECT (extract(epoch FROM claimed_at - now()) * 1000)::float8 + ${SIGNUP_CONFIRMATION_STALE_CLAIM_MS} AS ms
    FROM newsletter_signups
    WHERE id = ${signupId}::uuid AND state = 'pending'
      AND claimed_at >= now() - (${SIGNUP_CONFIRMATION_STALE_CLAIM_MS} * interval '1 millisecond')
  `)
  return row ? Math.max(0, row.ms) : null
}

const releaseClaim = async (prisma: PrismaClient, signupId: string, claimedAt: string): Promise<void> => {
  await prisma.$executeRaw(Prisma.sql`
    UPDATE newsletter_signups SET claimed_at = NULL
    WHERE id = ${signupId}::uuid AND claimed_at = ${claimedAt}::timestamp
  `)
}

/** Accepted: stamped, and the claim let go. A link just sent is a fresh thirty days for the expiry sweep. */
const settleSent = async (prisma: PrismaClient, signupId: string, claimedAt: string): Promise<void> => {
  await prisma.$executeRaw(Prisma.sql`
    UPDATE newsletter_signups SET confirmation_sent_at = now(), claimed_at = NULL, updated_at = now()
    WHERE id = ${signupId}::uuid AND claimed_at = ${claimedAt}::timestamp
  `)
}

export const sendNewsletterSignupConfirmation = async (
  deps: SignupConfirmationDeps,
  job: NewsletterSignupConfirmationJob,
  run: SignupConfirmationRun,
): Promise<void> => {
  const { prisma } = deps
  const signup = await prisma.newsletterSignup.findUnique({
    where: { id: job.signupId },
    select: {
      confirmationCount: true, email: true, id: true, organizationId: true, state: true, teamId: true,
      form: { select: { language: true, organizationId: true, senderConnectionId: true, teamId: true, title: true } },
      team: { select: { name: true } },
    },
  })
  // Confirmed, added, expired or gone; or an older twin of a resend, which the resend's own job answers.
  if (!signup || signup.state !== 'pending' || signup.confirmationCount > job.count) return
  const to = normalizeOutboundAddress(signup.email)
  if (!to) {
    console.warn(`[worker.newsletter] signup ${signup.id}: its address cannot be written to`)
    return
  }
  const origins = deps.origins()

  const sender = await resolveNewsletterSender(prisma, signup.form, deps.encryptionSecret)
  // No mailbox, or one that is gone, disconnected or waiting to be reconnected: read again later, never dialled.
  if (!sender) return tryAgainLater(signup.id, run, 'sender_unavailable')

  const settings = await prisma.newsletterSettings.findFirst({
    where: { organizationId: signup.organizationId, teamId: signup.teamId },
    select: { postalAddress: true },
  })
  // A From name is one header line.
  const teamName = signup.team.name.replace(/\s+/g, ' ').trim()
  const token = issueNewsletterSignupToken(signup.id, deps.secret)
  const rendered = renderNewsletterSignupConfirmationEmail({
    confirmUrl: `${origins.api}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.confirm(token)}`,
    email: to,
    formTitle: signup.form.title,
    language: UiLanguageSchema.parse(signup.form.language),
    postalAddress: settings?.postalAddress ?? '',
    teamName,
  })

  const claimedAt = await claimSignup(prisma, job, run)
  if (!claimedAt) {
    const leftMs = await otherClaimLeftMs(prisma, signup.id)
    // Another worker is sending it now. Should that one fail, this job is the one left to send it.
    if (leftMs !== null) {
      throw new QueueRetryAfterError('Another worker holds this signup.', Math.ceil(leftMs) + 1_000, {
        reason: 'newsletter_signup_claimed',
      })
    }
    return
  }
  try {
    await (deps.deliver ?? deliverFromMailbox)(sender, {
      fromName: teamName || null,
      html: rendered.html,
      // One per signup and count, so a mail server that sees it twice can tell.
      messageId: `signup-${signup.id}.${job.count}@${domainOf(sender.connection.address)}`,
      subject: rendered.subject,
      text: rendered.text,
      to: [to],
    })
  } catch (error) {
    const failure = await readFailure(prisma, sender, error)
    await releaseClaim(prisma, signup.id, claimedAt)
    if (failure === null) throw error
    if (failure === 'refused') {
      // The address takes no mail. Asking again says the same; the row expires as any unconfirmed one does.
      console.warn(`[worker.newsletter] signup ${signup.id}: the recipient's server refused the confirmation email`)
      return
    }
    return tryAgainLater(signup.id, run, 'mail_not_now')
  }
  await settleSent(prisma, signup.id, claimedAt)
}
