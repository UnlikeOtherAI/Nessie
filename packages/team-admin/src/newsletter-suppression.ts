import type { Prisma, PrismaClient } from '@prisma/client'

/**
 * The team's skip list, by address: the people who unsubscribed and the
 * addresses whose mail bounced for good (docs/standards/newsletter.md →
 * "Leaving, and coming back"). It is read twice for every send — when the
 * audience is worked out and again as each recipient is claimed — and written
 * by the public unsubscribe route and by the sender when a server rejects an
 * address.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type NewsletterSkipKind = 'bounced' | 'unsubscribed'

/** Every newsletter of the team, as a `scopeKey`. A list's own key is its id. */
export const NEWSLETTER_ALL_LISTS = 'all'

export const normalizeNewsletterEmail = (email: string): string => email.trim().toLowerCase()

/**
 * Which of these addresses a campaign to `listId` must not be sent to, and
 * why. Unsubscribing from every newsletter, unsubscribing from this list and
 * a bounce all skip; unsubscribing from another list does not.
 */
export const newsletterSkippedEmails = async (
  db: Db,
  input: { emails: readonly string[]; listId: string | null; teamId: string },
): Promise<Map<string, NewsletterSkipKind>> => {
  const emails = [...new Set(input.emails.map(normalizeNewsletterEmail))]
  if (emails.length === 0) return new Map()
  const rows = await db.newsletterSuppression.findMany({
    where: {
      teamId: input.teamId,
      email: { in: emails },
      OR: [
        { kind: 'bounced' },
        { kind: 'unsubscribed', scopeKey: { in: [NEWSLETTER_ALL_LISTS, ...(input.listId ? [input.listId] : [])] } },
      ],
    },
    select: { email: true, kind: true },
  })
  const skipped = new Map<string, NewsletterSkipKind>()
  // A person who asked to leave is told so even when their mail also bounced.
  for (const row of rows) {
    if (row.kind === 'unsubscribed' || !skipped.has(row.email)) skipped.set(row.email, row.kind as NewsletterSkipKind)
  }
  return skipped
}

/** Adds an address to the skip list; one already there for the same reason and reach is left as it is. */
export const addNewsletterSuppression = async (
  db: Db,
  input: {
    authorityId?: string | null
    campaignId?: string | null
    email: string
    kind: NewsletterSkipKind
    /** The list an unsubscribe is from; null for every newsletter, and for a bounce. */
    listId: string | null
    organizationId: string
    providerRecordId?: string | null
    reason?: string | null
    teamId: string
  },
): Promise<void> => {
  await db.newsletterSuppression.createMany({
    data: [{
      authorityId: input.authorityId ?? null,
      campaignId: input.campaignId ?? null,
      email: normalizeNewsletterEmail(input.email),
      kind: input.kind,
      listId: input.listId,
      organizationId: input.organizationId,
      providerRecordId: input.providerRecordId ?? null,
      reason: input.reason ?? null,
      scopeKey: input.listId ?? NEWSLETTER_ALL_LISTS,
      teamId: input.teamId,
    }],
    skipDuplicates: true,
  })
}
