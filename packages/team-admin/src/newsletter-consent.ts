import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  NEWSLETTER_CONSENT_WRITE_TOPIC,
  NewsletterConsentWriteJobSchema,
  type NewsletterConsentWriteJob,
} from '@nessie/schemas'

/**
 * A person's marketing consent is the CRM's, and it moves on the person's own
 * act (docs/standards/newsletter-signup-forms.md → "Consent"): signing up, pressing the
 * confirmation link, unsubscribing from everything, subscribing again. Each
 * act queues one write for the worker, in the transaction that made the act
 * durable here, so the CRM learns of it at once and not when a colleague next
 * opens a page.
 */

/**
 * One job per act: the team, the address (as a hash, so the key names nobody)
 * and the moment. A replay of the same act is the same job; a later act is
 * another, and the worker's `at` keeps a late one from undoing it.
 */
export const newsletterConsentWriteKey = (job: Pick<NewsletterConsentWriteJob, 'at' | 'email' | 'teamId'>): string =>
  `newsletter-consent:${job.teamId}:${createHash('sha256').update(job.email).digest('hex').slice(0, 16)}:${job.at}`

export const enqueueNewsletterConsentWrite = (
  db: Pick<PrismaClient, '$executeRaw'>,
  job: NewsletterConsentWriteJob,
): Promise<boolean> => {
  const parsed = NewsletterConsentWriteJobSchema.parse({ ...job, email: job.email.trim().toLowerCase() })
  return enqueueQueueJob(db, {
    idempotencyKey: newsletterConsentWriteKey(parsed),
    maxAttempts: 20,
    payload: parsed,
    topic: NEWSLETTER_CONSENT_WRITE_TOPIC,
  })
}
