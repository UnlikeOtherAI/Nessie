import type { PrismaClient } from '@prisma/client'
import type { OutboundEmail } from '@nessie/agent-mail'
import { QueueRetryAfterError, type EncryptionKeyRingInput } from '@nessie/runtime'

import { deliverFromMailbox, readMailboxFailure, type MailboxMessageDeliver } from '../newsletter/mailbox-send.js'
import { newsletterSignupRetryMs } from '../newsletter/pacing.js'
import { resolveNewsletterSender, type NewsletterSender } from '../newsletter/sender.js'
import {
  claimSubmissionEmail,
  otherSubmissionClaimLeftMs,
  releaseSubmissionEmail,
  skipSubmissionEmail,
  type SubmissionEmail,
} from './mailbox-claim.js'

/**
 * One of a submission's emails through the form's notify mailbox
 * (docs/standards/contact-forms.md → "The emails"), sent as a signup's
 * confirmation is: the mailbox read afresh, the row claimed, the message
 * handed over once, and the answer read by `readMailboxFailure`. A form with
 * no mailbox sends nothing and says so on the row (`noMailbox`); an address
 * refused for good is `refused`; a mailbox that needs a person or a server
 * that says "not now" is tried again for a day, then `unsent`.
 */

export type SubmissionEmailDeps = {
  deliver?: MailboxMessageDeliver
  encryptionSecret: EncryptionKeyRingInput
  prisma: PrismaClient
}

export type SubmissionEmailOutcome = 'done' | 'later'

/** Again later, as the queue counts this job's tries; null once a day of trying is spent. */
export const submissionRetryError = (attempt: number, reason: string): QueueRetryAfterError | null => {
  const waitMs = newsletterSignupRetryMs(attempt)
  return waitMs === null ? null : new QueueRetryAfterError('A contact form job will be tried again.', waitMs, {
    reason: `contact_form_${reason}`,
  })
}

export const sendSubmissionEmail = async (
  deps: SubmissionEmailDeps,
  input: {
    attempt: number
    kind: SubmissionEmail
    message: (sender: NewsletterSender) => Omit<OutboundEmail, 'fromAddress'>
    owner: { organizationId: string; senderConnectionId: string | null; teamId: string }
    submissionId: string
  },
): Promise<SubmissionEmailOutcome> => {
  const { prisma } = deps
  const lastTry = newsletterSignupRetryMs(input.attempt) === null
  if (!input.owner.senderConnectionId) {
    await skipSubmissionEmail(prisma, input.kind, input.submissionId, 'noMailbox')
    return 'done'
  }
  const sender = await resolveNewsletterSender(prisma, input.owner, deps.encryptionSecret)
  // Gone, disconnected or waiting to be reconnected: read again later, never dialled.
  if (!sender) {
    if (!lastTry) return 'later'
    await skipSubmissionEmail(prisma, input.kind, input.submissionId, 'unsent')
    return 'done'
  }
  const claimedAt = await claimSubmissionEmail(prisma, input.kind, input.submissionId)
  if (!claimedAt) {
    const leftMs = await otherSubmissionClaimLeftMs(prisma, input.kind, input.submissionId)
    // Another worker is sending it now. Should that one fail, this job is the one left to send it.
    if (leftMs !== null) {
      throw new QueueRetryAfterError('Another worker holds this submission.', Math.ceil(leftMs) + 1_000, {
        reason: 'contact_form_claimed',
      })
    }
    return 'done'
  }
  try {
    await (deps.deliver ?? deliverFromMailbox)(sender, input.message(sender))
  } catch (error) {
    const failure = await readMailboxFailure(prisma, sender, error)
    if (failure === null) {
      await releaseSubmissionEmail(prisma, input.kind, input.submissionId, claimedAt, { retry: true })
      throw error
    }
    if (failure === 'refused' || lastTry) {
      console.warn(`[worker.contact] submission ${input.submissionId}: its ${input.kind} email was not sent (${failure})`)
      await releaseSubmissionEmail(prisma, input.kind, input.submissionId, claimedAt, {
        skipped: failure === 'refused' ? 'refused' : 'unsent',
      })
      return 'done'
    }
    await releaseSubmissionEmail(prisma, input.kind, input.submissionId, claimedAt, { retry: true })
    return 'later'
  }
  await releaseSubmissionEmail(prisma, input.kind, input.submissionId, claimedAt, { sent: true })
  return 'done'
}
