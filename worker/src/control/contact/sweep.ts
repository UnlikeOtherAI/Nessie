import { Prisma, type PrismaClient } from '@prisma/client'
import { CONTACT_FORM_LIMITS } from '@nessie/schemas'

import { SIGNUP_CONFIRMATION_STALE_CLAIM_MS, SIGNUP_SWEEP_BATCH } from '../newsletter/pacing.js'

/**
 * What no job does for a contact form (docs/standards/contact-forms.md →
 * "Kept for a year"): a marketing confirmation nobody pressed within
 * `confirmationDays` lapses, and its link stops confirming anything; the
 * submission stays. A submission kept `submissionKeptDays` is deleted with
 * every answer it held; the CRM record and its place on the list stay. Each
 * statement takes a bounded batch `FOR UPDATE SKIP LOCKED`, so replicas
 * ticking together split the rows between them (horizontal-scaling
 * invariant 2), and a confirmation a live worker is sending is left to it.
 */

/** Pending marketing confirmations whose days have passed, and whose email no live worker is sending, lapse. */
export const lapseContactFormMarketing = (prisma: PrismaClient): Promise<number> =>
  prisma.$executeRaw(Prisma.sql`
    UPDATE contact_form_submissions s SET marketing = 'lapsed', marketing_claimed_at = NULL
    FROM (
      SELECT id FROM contact_form_submissions
      WHERE marketing = 'pending'
        AND created_at < now() - (${CONTACT_FORM_LIMITS.confirmationDays} * interval '1 day')
        AND (marketing_claimed_at IS NULL
          OR marketing_claimed_at < now() - (${SIGNUP_CONFIRMATION_STALE_CLAIM_MS} * interval '1 millisecond'))
      ORDER BY created_at
      LIMIT ${SIGNUP_SWEEP_BATCH}
      FOR UPDATE SKIP LOCKED
    ) due
    WHERE s.id = due.id
  `)

/** Submissions past the days a form keeps them are deleted. */
export const forgetOldContactFormSubmissions = (prisma: PrismaClient): Promise<number> =>
  prisma.$executeRaw(Prisma.sql`
    DELETE FROM contact_form_submissions s
    USING (
      SELECT id FROM contact_form_submissions
      WHERE created_at < now() - (${CONTACT_FORM_LIMITS.submissionKeptDays} * interval '1 day')
      ORDER BY created_at
      LIMIT ${SIGNUP_SWEEP_BATCH}
      FOR UPDATE SKIP LOCKED
    ) old
    WHERE s.id = old.id
  `)

export const sweepContactForms = async (prisma: PrismaClient): Promise<void> => {
  await lapseContactFormMarketing(prisma)
  await forgetOldContactFormSubmissions(prisma)
}
