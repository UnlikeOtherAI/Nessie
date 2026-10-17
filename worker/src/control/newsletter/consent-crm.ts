import { createHash } from 'node:crypto'

import type { NewsletterConsentSource, NewsletterConsentState, NewsletterConsentWriteJob } from '@nessie/schemas'

/**
 * What the consent write asks of a team's CRM, and what a CRM may answer,
 * whichever CRM it is (docs/standards/newsletter-signup-forms.md):
 * `consent-deepcrm.ts` and `consent-hubspot.ts` each turn one into the other.
 */

export type ConsentWrite = {
  at: string
  /** The record to make when nobody has the address yet; null writes consent onto a record that exists, or nothing. */
  create: Record<string, unknown> | null
  email: string
  /** The same for every try of one act, so a CRM that took it once takes it once. */
  idempotencyKey: string
  /**
   * The write asserts no consent of its own: it makes or matches the record and
   * leaves whatever consent the person has as it is. A contact form's submission
   * is this — writing in is not agreeing to marketing, nor declining it.
   */
  recordOnly?: boolean
  source: NewsletterConsentSource
  state: NewsletterConsentState
}

/** Why the CRM would not take a signup's record: the signup row's `blockedCode`. */
export type ConsentRefusal = 'approvalRequired' | 'denied' | 'duplicate' | 'invalid'

export type ConsentAnswer =
  /** Written, or nothing to write it on. `recordId` is the person's record; null when nobody has the address. */
  | { kind: 'written'; recordId: string | null }
  | { kind: 'refused'; refusal: ConsentRefusal }
  /** No answer, or one that says "not now": ask again later. */
  | { kind: 'unavailable'; reason: string }

/** One act, one key: the same job tried again, or enqueued twice, is one write. */
export const consentIdempotencyKey = (job: NewsletterConsentWriteJob): string =>
  `nessie-consent-${createHash('sha256')
    .update(JSON.stringify([
      job.teamId, job.email, job.state, job.source, job.at, job.signupId ?? null,
      ...(job.submissionId ? [job.submissionId] : []),
    ]))
    .digest('hex')
    .slice(0, 40)}`
