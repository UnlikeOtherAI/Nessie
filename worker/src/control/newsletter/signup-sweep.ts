import { Prisma, type PrismaClient } from '@prisma/client'
import {
  NEWSLETTER_SIGNUP_LIMITS,
  PUBLIC_FORM_IP_ADDRESS_KEPT_DAYS,
  PUBLIC_FORM_LOCATION_KEPT_DAYS,
} from '@nessie/schemas'
import { sweepPublicFormChallenges } from '@nessie/team-admin'

import { SIGNUP_CONFIRMATION_STALE_CLAIM_MS, SIGNUP_EXPIRED_KEPT_DAYS, SIGNUP_SWEEP_BATCH } from './pacing.js'

/**
 * What no job does for a signup: forget the people who never confirmed
 * (docs/standards/newsletter-signup-forms.md).
 *
 * A pending signup nobody has written to for `confirmationDays` — not made,
 * submitted again, resent or sent its email since — becomes `expired`, and its
 * link stops working. An expired one left alone for ninety days more is
 * deleted. Neither write counts as activity: the clock is `updated_at`, the
 * last time the person, the team or the confirmation email touched the row,
 * and the sweep leaves it as it was. Each statement takes a bounded batch
 * `FOR UPDATE SKIP LOCKED`, so replicas ticking together split the rows
 * between them (horizontal-scaling invariant 2). The same tick deletes the
 * public form challenges that expired unspent, clears where a signup came
 * from a year after it signed up, and clears the IP address a signup or a
 * contact form submission kept after thirty days
 * (docs/standards/public-form-location.md).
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

/** A signup's location is cleared after a year; the signup itself stays as it was. */
export const forgetNewsletterSignupLocations = async (prisma: PrismaClient): Promise<number> =>
  prisma.$executeRaw(Prisma.sql`
    UPDATE newsletter_signups s SET location = NULL
    FROM (
      SELECT id FROM newsletter_signups
      WHERE location IS NOT NULL
        AND created_at < now() - (${PUBLIC_FORM_LOCATION_KEPT_DAYS} * interval '1 day')
      ORDER BY created_at
      LIMIT ${SIGNUP_SWEEP_BATCH}
      FOR UPDATE SKIP LOCKED
    ) old
    WHERE s.id = old.id
  `)

/** The IP address a form was set to keep is cleared after its days; the row stays as it was. */
export const forgetPublicFormIpAddresses = async (prisma: PrismaClient): Promise<void> => {
  for (const table of [Prisma.sql`newsletter_signups`, Prisma.sql`contact_form_submissions`]) {
    await prisma.$executeRaw(Prisma.sql`
      UPDATE ${table} s SET ip_address = NULL
      FROM (
        SELECT id FROM ${table}
        WHERE ip_address IS NOT NULL
          AND created_at < now() - (${PUBLIC_FORM_IP_ADDRESS_KEPT_DAYS} * interval '1 day')
        ORDER BY created_at
        LIMIT ${SIGNUP_SWEEP_BATCH}
        FOR UPDATE SKIP LOCKED
      ) old
      WHERE s.id = old.id
    `)
  }
}

export const sweepNewsletterSignups = async (prisma: PrismaClient): Promise<void> => {
  await expireNewsletterSignups(prisma)
  await forgetExpiredNewsletterSignups(prisma)
  await forgetNewsletterSignupLocations(prisma)
  await forgetPublicFormIpAddresses(prisma)
  // The proofs of work pages fetched and never spent; deleting an expired row is safe on every replica at once.
  await sweepPublicFormChallenges(prisma)
}
