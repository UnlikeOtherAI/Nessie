import { Prisma, type PrismaClient } from '@prisma/client'
import { NEWSLETTER_SIGNUP_LIMITS } from '@nessie/schemas'
import { sweepPublicFormChallenges } from '@nessie/team-admin'

import { SIGNUP_CONFIRMATION_STALE_CLAIM_MS, SIGNUP_EXPIRED_KEPT_DAYS, SIGNUP_SWEEP_BATCH } from './pacing.js'

/**
 * What no job does for a signup: forget the people who never confirmed
 * (docs/standards/newsletter.md → "Signup forms").
 *
 * A pending signup nobody has written to for `confirmationDays` — not made,
 * submitted again, resent or sent its email since — becomes `expired`, and its
 * link stops working. An expired one left alone for ninety days more is
 * deleted. Neither write counts as activity: the clock is `updated_at`, the
 * last time the person, the team or the confirmation email touched the row,
 * and the sweep leaves it as it was. Each statement takes a bounded batch
 * `FOR UPDATE SKIP LOCKED`, so replicas ticking together split the rows
 * between them (horizontal-scaling invariant 2). The same tick deletes the
 * public form challenges that expired unspent.
 */

/** Pending signups whose thirty days have passed, and whose email no live worker is sending, expire. */
export const expireNewsletterSignups = async (prisma: PrismaClient): Promise<number> =>
  prisma.$executeRaw(Prisma.sql`
    UPDATE newsletter_signups s SET state = 'expired', claimed_at = NULL
    FROM (
      SELECT id FROM newsletter_signups
      WHERE state = 'pending'
        AND created_at < now() - (${NEWSLETTER_SIGNUP_LIMITS.confirmationDays} * interval '1 day')
        AND updated_at < now() - (${NEWSLETTER_SIGNUP_LIMITS.confirmationDays} * interval '1 day')
        AND (claimed_at IS NULL OR claimed_at < now() - (${SIGNUP_CONFIRMATION_STALE_CLAIM_MS} * interval '1 millisecond'))
      ORDER BY created_at
      LIMIT ${SIGNUP_SWEEP_BATCH}
      FOR UPDATE SKIP LOCKED
    ) due
    WHERE s.id = due.id
  `)

/** Expired signups nobody has written to for ninety days are deleted. */
export const forgetExpiredNewsletterSignups = async (prisma: PrismaClient): Promise<number> =>
  prisma.$executeRaw(Prisma.sql`
    DELETE FROM newsletter_signups s
    USING (
      SELECT id FROM newsletter_signups
      WHERE state = 'expired'
        AND created_at < now() - (${SIGNUP_EXPIRED_KEPT_DAYS} * interval '1 day')
        AND updated_at < now() - (${SIGNUP_EXPIRED_KEPT_DAYS} * interval '1 day')
      ORDER BY created_at
      LIMIT ${SIGNUP_SWEEP_BATCH}
      FOR UPDATE SKIP LOCKED
    ) old
    WHERE s.id = old.id
  `)

export const sweepNewsletterSignups = async (prisma: PrismaClient): Promise<void> => {
  await expireNewsletterSignups(prisma)
  await forgetExpiredNewsletterSignups(prisma)
  // The proofs of work pages fetched and never spent; deleting an expired row is safe on every replica at once.
  await sweepPublicFormChallenges(prisma)
}
