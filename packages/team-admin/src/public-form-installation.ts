import { Prisma } from '@prisma/client'
import type { NewsletterSignupInstallation } from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'

/**
 * Where a public form is live (docs/standards/newsletter-signup-forms.md →
 * "Where a form is live"): one writer for every kind of public form, so a
 * signup form and a contact form note their pages by the same rule.
 */

/** How many places a form remembers it was live on. */
export const PUBLIC_FORM_INSTALLED_ORIGINS = 20
/** A busy page is written down once an hour, not once a request. */
const SEEN_EVERY_MS = 60 * 60_000

/** The table each kind of form lives in; the only names this statement is ever built with. */
const TABLES = {
  contact: Prisma.raw('contact_forms'),
  signup: Prisma.raw('newsletter_signup_forms'),
} as const

export type PublicFormKind = keyof typeof TABLES

/**
 * The snippet ran on `origin`: the form is live there. Origins are kept in the
 * order first seen and the channel is named after the first, because outside
 * a browser an `Origin` can be forged: a later caller adds to the list, never
 * renames it, and once twenty are held a new one is dropped. An origin already
 * known is written down at most once an hour. One conditional statement, so
 * two replicas seeing the same page agree.
 */
export const recordPublicFormSeen = async (
  db: NewsletterDb,
  kind: PublicFormKind,
  formId: string,
  origin: string,
  now: Date = new Date(),
): Promise<boolean> => {
  const at = Prisma.sql`(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')`
  const since = Prisma.sql`(${new Date(now.getTime() - SEEN_EVERY_MS).toISOString()}::timestamptz AT TIME ZONE 'UTC')`
  const written = await db.$executeRaw(Prisma.sql`
    UPDATE ${TABLES[kind]}
       SET installed_first_seen_at = COALESCE(installed_first_seen_at, ${at}),
           installed_last_seen_at = ${at},
           installed_origins = CASE WHEN ${origin} = ANY(installed_origins) THEN installed_origins
                                    ELSE installed_origins || ARRAY[${origin}]::text[] END
     WHERE id = ${formId}::uuid
       AND CASE WHEN ${origin} = ANY(installed_origins)
                THEN installed_last_seen_at IS NULL OR installed_last_seen_at <= ${since}
                ELSE cardinality(installed_origins) < ${PUBLIC_FORM_INSTALLED_ORIGINS} END
  `)
  return written === 1
}

/** Where the snippet has run, or null until a real page has loaded it. */
export const publicFormInstallation = (row: {
  installedFirstSeenAt: Date | null
  installedLastSeenAt: Date | null
  installedOrigins: string[]
}): NewsletterSignupInstallation | null =>
  row.installedFirstSeenAt && row.installedLastSeenAt && row.installedOrigins.length > 0
    ? {
      firstSeenAt: row.installedFirstSeenAt.toISOString(),
      lastSeenAt: row.installedLastSeenAt.toISOString(),
      origins: row.installedOrigins.slice(0, PUBLIC_FORM_INSTALLED_ORIGINS),
    }
    : null
