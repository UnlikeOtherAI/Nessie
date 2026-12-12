import { Prisma, type PrismaClient } from '@prisma/client'

import { SIGNUP_CONFIRMATION_STALE_CLAIM_MS } from '../newsletter/pacing.js'

/**
 * A contact form submission's two emails — the note to the team and the
 * marketing confirmation — are each claimed before the message is handed
 * over and stamped after (docs/standards/contact-forms.md), so two workers
 * never send one at once. A claim older than a signup confirmation's stale
 * horizon was left by a worker that is gone, and the next job takes it over.
 */

const COLUMNS = {
  marketing: {
    claimed: Prisma.raw('marketing_claimed_at'),
    pending: Prisma.sql`marketing = 'pending' AND marketing_sent_at IS NULL AND marketing_skipped IS NULL`,
    sent: Prisma.raw('marketing_sent_at'),
    skipped: Prisma.raw('marketing_skipped'),
  },
  notify: {
    claimed: Prisma.raw('notify_claimed_at'),
    pending: Prisma.sql`notified_at IS NULL AND notify_skipped IS NULL`,
    sent: Prisma.raw('notified_at'),
    skipped: Prisma.raw('notify_skipped'),
  },
} as const

export type SubmissionEmail = keyof typeof COLUMNS

const STALE = Prisma.sql`now() - (${SIGNUP_CONFIRMATION_STALE_CLAIM_MS} * interval '1 millisecond')`

/** The claim, in one statement: not sent, not skipped, and nobody else's live claim. Answers the claim as written. */
export const claimSubmissionEmail = async (
  prisma: PrismaClient, email: SubmissionEmail, submissionId: string,
): Promise<string | null> => {
  const column = COLUMNS[email]
  const rows = await prisma.$queryRaw<Array<{ claimedAt: string }>>(Prisma.sql`
    UPDATE contact_form_submissions SET ${column.claimed} = now()
     WHERE id = ${submissionId}::uuid AND ${column.pending}
       AND (${column.claimed} IS NULL OR ${column.claimed} < ${STALE})
    RETURNING ${column.claimed}::text AS "claimedAt"
  `)
  return rows[0]?.claimedAt ?? null
}

/** How long another worker's live claim has left, or null when no live claim is what stopped this one. */
export const otherSubmissionClaimLeftMs = async (
  prisma: PrismaClient, email: SubmissionEmail, submissionId: string,
): Promise<number | null> => {
  const column = COLUMNS[email]
  const [row] = await prisma.$queryRaw<Array<{ ms: number }>>(Prisma.sql`
    SELECT (extract(epoch FROM ${column.claimed} - now()) * 1000)::float8 + ${SIGNUP_CONFIRMATION_STALE_CLAIM_MS} AS ms
      FROM contact_form_submissions
     WHERE id = ${submissionId}::uuid AND ${column.pending} AND ${column.claimed} >= ${STALE}
  `)
  return row ? Math.max(0, row.ms) : null
}

/**
 * Lets the claim go: as sent (stamped now), as skipped with the reason, or
 * just released to be tried again. Only the claim this worker holds is moved.
 */
export const releaseSubmissionEmail = async (
  prisma: PrismaClient,
  email: SubmissionEmail,
  submissionId: string,
  claimedAt: string,
  outcome: { sent: true } | { skipped: string } | { retry: true },
): Promise<void> => {
  const column = COLUMNS[email]
  const settle = 'sent' in outcome ? Prisma.sql`, ${column.sent} = now()`
    : 'skipped' in outcome ? Prisma.sql`, ${column.skipped} = ${outcome.skipped}` : Prisma.empty
  await prisma.$executeRaw(Prisma.sql`
    UPDATE contact_form_submissions SET ${column.claimed} = NULL ${settle}, updated_at = now()
     WHERE id = ${submissionId}::uuid AND ${column.claimed} = ${claimedAt}::timestamp
  `)
}

/** Settles the email without a claim: there was nothing to send it through, so nothing was handed over. */
export const skipSubmissionEmail = async (
  prisma: PrismaClient, email: SubmissionEmail, submissionId: string, reason: string,
): Promise<void> => {
  const column = COLUMNS[email]
  await prisma.$executeRaw(Prisma.sql`
    UPDATE contact_form_submissions SET ${column.skipped} = ${reason}, updated_at = now()
     WHERE id = ${submissionId}::uuid AND ${column.pending}
  `)
}
