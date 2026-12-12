import type { PrismaClient } from '@prisma/client'
import { parseNewsletterSettings } from '@nessie/db'
import {
  NEWSLETTER_PUBLIC_PATHS,
  UiLanguageSchema,
  newsletterFooterLines,
  type NewsletterPublicUnsubscribe,
  type NewsletterUnsubscribeReason,
  type UiLanguage,
} from '@nessie/schemas'

import { enqueueNewsletterConsentWrite } from '../newsletter-consent.js'
import { NEWSLETTER_ALL_LISTS, addNewsletterSuppression } from '../newsletter-suppression.js'
import { issueOutreachRecipientToken } from '../newsletter-tokens.js'
import type { OutreachDb } from './errors.js'

/**
 * A marketing email's way out (docs/standards/outreach.md → "Consent,
 * opt-out, STOP"). It is the newsletter's: the same plain-text footer, the
 * same `List-Unsubscribe` one-click address and the same public unsubscribe
 * page and route, reached with the recipient's own `o:` token. Leaving puts
 * the address on the team's skip list for every newsletter and every
 * outreach email (`NewsletterSuppression` scope `all`) and declines
 * marketing in the CRM. A service email carries none of it.
 */

/** The footer's language: the recipient's, where Nessie has the footer in it, else English. */
export const outreachFooterLanguage = (tag: string): UiLanguage => {
  const exact = UiLanguageSchema.safeParse(tag)
  if (exact.success) return exact.data
  const base = UiLanguageSchema.safeParse(tag.split('-')[0]!.toLowerCase())
  return base.success ? base.data : 'en-GB'
}

export type OutreachEmailCompliance = {
  /** The paragraphs that end the email, after a rule, as the newsletter's plain text ends. */
  footer: string
  listUnsubscribe: { url: string }
}

/** The footer and the one-click address for one recipient of a marketing email; null for a service email. */
export const outreachEmailCompliance = async (
  db: OutreachDb,
  input: {
    batch: { organizationId: string; purpose: string; teamId: string }
    recipient: { id: string; language: string }
    origins: { admin: string; api: string }
    secret: string
  },
): Promise<OutreachEmailCompliance | null> => {
  if (input.batch.purpose !== 'marketing') return null
  const { organizationId, teamId } = input.batch
  const team = await db.team.findFirst({
    where: { id: teamId, project: { organizationId } },
    select: { name: true, newsletterSettings: true },
  })
  const settings = parseNewsletterSettings(team?.newsletterSettings)
  const token = issueOutreachRecipientToken(input.recipient.id, input.secret)
  const lines = newsletterFooterLines({ language: outreachFooterLanguage(input.recipient.language),
    postalAddress: settings?.postalAddress ?? '', teamName: team?.name ?? '',
    unsubscribeAllUrl: `${input.origins.admin}${NEWSLETTER_PUBLIC_PATHS.unsubscribePage(token, 'all')}`,
    unsubscribeUrl: null })
  return { footer: ['----------', ...lines].join('\n\n'),
    listUnsubscribe: { url: `${input.origins.api}${NEWSLETTER_PUBLIC_PATHS.unsubscribeApi(token)}` } }
}

/** The email recipient a token named, with what the page says about them; null when there is none. */
const emailRecipient = (db: OutreachDb, recipientId: string) => db.outreachRecipient.findFirst({
  where: { batch: { channel: 'email' }, id: recipientId },
  select: { address: true, authorityId: true, organizationId: true, providerRecordId: true, teamId: true,
    batch: { select: { team: { select: { name: true } } } } },
})

type EmailRecipient = NonNullable<Awaited<ReturnType<typeof emailRecipient>>>

const publicView = async (db: OutreachDb, recipient: EmailRecipient): Promise<NewsletterPublicUnsubscribe> => {
  const stopped = await db.newsletterSuppression.count({ where: { email: recipient.address, kind: 'unsubscribed',
    scopeKey: NEWSLETTER_ALL_LISTS, teamId: recipient.teamId } })
  return { email: recipient.address, scope: stopped > 0 ? 'all' : null, teamName: recipient.batch.team.name ?? '' }
}

/** What the unsubscribe page shows for an outreach recipient, or nothing when there is no such email recipient. */
export const readOutreachUnsubscribe = async (prisma: PrismaClient, recipientId: string):
Promise<NewsletterPublicUnsubscribe | null> => {
  const recipient = await emailRecipient(prisma, recipientId)
  return recipient ? publicView(prisma, recipient) : null
}

/**
 * Takes the address off every newsletter and outreach email of the team and
 * declines marketing in the CRM. A batch has no list of its own to leave, so
 * whatever the page asked, the stop is the team's whole skip list.
 */
export const unsubscribeOutreachRecipient = async (
  prisma: PrismaClient,
  input: { reason: NewsletterUnsubscribeReason | null; recipientId: string },
  now: Date = new Date(),
): Promise<NewsletterPublicUnsubscribe | null> => prisma.$transaction(async (tx) => {
  const recipient = await emailRecipient(tx, input.recipientId)
  if (!recipient) return null
  await addNewsletterSuppression(tx, { authorityId: recipient.authorityId, email: recipient.address,
    kind: 'unsubscribed', listId: null, organizationId: recipient.organizationId,
    providerRecordId: recipient.providerRecordId, reason: input.reason, teamId: recipient.teamId })
  await enqueueNewsletterConsentWrite(tx, { at: now.toISOString(), email: recipient.address, source: 'unsubscribe',
    state: 'declined', teamId: recipient.teamId })
  return publicView(tx, recipient)
})

/** The person's own undo, as a newsletter's: off the skip list, and consent given again in the CRM. */
export const resubscribeOutreachRecipient = async (prisma: PrismaClient, recipientId: string, now: Date = new Date()):
Promise<NewsletterPublicUnsubscribe | null> => prisma.$transaction(async (tx) => {
  const recipient = await emailRecipient(tx, recipientId)
  if (!recipient) return null
  await tx.newsletterSuppression.deleteMany({ where: { email: recipient.address, kind: 'unsubscribed',
    scopeKey: NEWSLETTER_ALL_LISTS, teamId: recipient.teamId } })
  await enqueueNewsletterConsentWrite(tx, { at: now.toISOString(), email: recipient.address, source: 'resubscribe',
    state: 'confirmed', teamId: recipient.teamId })
  return publicView(tx, recipient)
})
