import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  CONTACT_FORM_MARKETING_CONFIRMATION_TOPIC,
  CONTACT_FORM_SUBMITTED_TOPIC,
  ContactFormMarketingConfirmationJobSchema,
  ContactFormSubmittedJobSchema,
  type ContactFormPublic,
  type ContactFormValue,
  type NewsletterSignupFlag,
  type PublicFormLocation,
} from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import { enqueueNewsletterConsentWrite } from './newsletter-consent.js'
import { NEWSLETTER_ALL_LISTS } from './newsletter-suppression.js'
import {
  contactFormBlock,
  contactFormFields,
  contactFormInclude,
  contactFormLanguage,
  type ContactFormRow,
} from './contact-forms.js'
import { publicFormManagedChallenge, type PublicFormManagedChallenge } from './public-form-challenges.js'
import { publicFormLocationColumn } from './public-form-rows.js'

/**
 * What a contact form does for people with no session
 * (docs/standards/contact-forms.md): the form as the world sees it, a submit
 * kept as a submission with the worker told of it, and the marketing
 * confirmation link that makes a ticked box consent.
 */

const publicFormInclude = {
  ...contactFormInclude,
  team: {
    select: {
      name: true,
      newsletterSettings: { select: { challengeProvider: true, challengeSecretRef: true, challengeSiteKey: true } },
    },
  },
} satisfies Prisma.ContactFormInclude

export type ContactFormPublicRow = Prisma.ContactFormGetPayload<{ include: typeof publicFormInclude }>

/** The managed challenge the form asks, under the team's own site key, while the team holds its keys. */
export const contactFormManagedChallenge = (row: ContactFormPublicRow): PublicFormManagedChallenge | null =>
  publicFormManagedChallenge(row.challenge, row.team.newsletterSettings)

/** The form by its id alone, as a public address names it; null when it is not there. */
export const loadContactFormPublicForm = (db: NewsletterDb, formId: string): Promise<ContactFormPublicRow | null> =>
  db.contactForm.findUnique({ where: { id: formId }, include: publicFormInclude })

/** The form as the embed, the hosted page and the brief draw it: nothing of the team's CRM. */
export const contactFormPublicView = (row: ContactFormPublicRow): ContactFormPublic => {
  const managed = contactFormManagedChallenge(row)
  return {
    accepting: contactFormBlock(row) === null,
    buttonLabel: row.buttonLabel,
    challenge: managed ? { provider: managed.provider, siteKey: managed.siteKey } : null,
    description: row.description,
    fields: contactFormFields(row).map(({ propertyKey: _hidden, ...field }) => field),
    id: row.id,
    language: contactFormLanguage(row),
    style: row.style === 'horizontal' || row.style === 'unstyled' ? row.style : 'classic',
    successMessage: row.successMessage,
    brandName: row.title,
    title: row.title,
  }
}

/** What a submit that passed the form's own rules carries. */
export type ContactFormIntake = {
  email: string
  /** What the request itself showed: a throwaway address, a very quick fill. `repeated` is added here. */
  flags: NewsletterSignupFlag[]
  /** The sender's address itself; null when the form does not record it. */
  ipAddress: string | null
  /** Roughly where it came from, looked up from the sender's address; null when the form does not record it. */
  location: PublicFormLocation | null
  /** Whether the marketing tick box was ticked. */
  marketing: boolean
  pageOrigin: string | null
  source: 'api' | 'embed' | 'page'
  values: Record<string, ContactFormValue>
}

const REPEATED_MS = 24 * 60 * 60_000

/**
 * Keeps a submit as a submission and tells the worker of it, in one
 * transaction: the CRM record, the list and the team's email follow from the
 * job. A ticked marketing box makes the submission `pending` and queues its
 * confirmation email; `allowMarketingEmail` is asked only then, and a "no"
 * keeps nothing, so a person cannot be sent confirmation emails faster than a
 * signup form would send them. An address that came to any of the team's
 * contact forms in the last day is flagged `repeated`.
 */
export const recordContactFormSubmission = async (
  prisma: PrismaClient,
  form: Pick<ContactFormRow, 'id' | 'organizationId' | 'teamId'>,
  intake: ContactFormIntake,
  allowMarketingEmail: () => Promise<boolean>,
): Promise<'sent' | 'tooMany'> => {
  if (intake.marketing && !await allowMarketingEmail()) return 'tooMany'
  const seen = await prisma.contactFormSubmission.count({
    where: { email: intake.email, teamId: form.teamId, createdAt: { gte: new Date(Date.now() - REPEATED_MS) } },
  })
  const flags = [...new Set<NewsletterSignupFlag>([...intake.flags, ...(seen > 0 ? ['repeated' as const] : [])])]
  await prisma.$transaction(async (tx) => {
    const row = await tx.contactFormSubmission.create({
      data: {
        email: intake.email,
        flags,
        formId: form.id,
        ipAddress: intake.ipAddress,
        location: publicFormLocationColumn(intake.location),
        marketing: intake.marketing ? 'pending' : 'none',
        organizationId: form.organizationId,
        pageOrigin: intake.pageOrigin,
        source: intake.source,
        teamId: form.teamId,
        values: intake.values as Prisma.InputJsonValue,
      },
      select: { id: true },
    })
    const job = { submissionId: row.id, teamId: form.teamId }
    await enqueueQueueJob(tx, {
      idempotencyKey: `contact-form-submitted:${row.id}`,
      maxAttempts: 20,
      payload: ContactFormSubmittedJobSchema.parse(job),
      topic: CONTACT_FORM_SUBMITTED_TOPIC,
    })
    if (intake.marketing) {
      await enqueueQueueJob(tx, {
        idempotencyKey: `contact-form-marketing:${row.id}`,
        payload: ContactFormMarketingConfirmationJobSchema.parse(job),
        topic: CONTACT_FORM_MARKETING_CONFIRMATION_TOPIC,
      })
    }
  })
  return 'sent'
}

/**
 * Where a marketing confirmation link stands: it just confirmed
 * (`confirmed`), it was pressed before (`already`), or there is nothing to
 * confirm — the box was not ticked, or the confirmation lapsed (`lapsed`).
 * Null when the link names nobody.
 */
export type ContactFormMarketingConfirmation = {
  email: string
  formId: string
  outcome: 'already' | 'confirmed' | 'lapsed'
}

type Held = { email: string; formId: string; id: string; listId: string | null; marketing: string;
  organizationId: string; subscriberListJoinedAt: Date | null; teamId: string }

const holdSubmission = async (db: NewsletterDb, submissionId: string, lock: boolean): Promise<Held | null> => {
  const [row] = await db.$queryRaw<Held[]>(Prisma.sql`
    SELECT s.id, s.marketing, s.email, s.form_id AS "formId", s.team_id AS "teamId",
      s.organization_id AS "organizationId", s.subscriber_list_joined_at AS "subscriberListJoinedAt",
      s.list_id AS "listId"
      FROM contact_form_submissions s
     WHERE s.id = ${submissionId}::uuid
     ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}
  `)
  return row ?? null
}

const outcomeOf = (marketing: string): ContactFormMarketingConfirmation['outcome'] =>
  marketing === 'pending' ? 'confirmed' : marketing === 'confirmed' ? 'already' : 'lapsed'

const standing = (row: Held, outcome: ContactFormMarketingConfirmation['outcome']): ContactFormMarketingConfirmation =>
  ({ email: row.email, formId: row.formId, outcome })

/** What pressing the link would do, changing nothing: a link checker's `HEAD`. */
export const peekContactFormMarketingConfirmation = async (
  db: NewsletterDb,
  submissionId: string,
): Promise<ContactFormMarketingConfirmation | null> => {
  const row = await holdSubmission(db, submissionId, false)
  return row ? standing(row, outcomeOf(row.marketing)) : null
}

/**
 * The person pressed the link: a `pending` submission's marketing is
 * `confirmed`, and the worker writes their consent as `confirmed` from
 * `contact_form`. As a signup's confirmation is, it is also their own
 * *Subscribe again*: it lifts the stops they asked for on the submission's list and
 * on every newsletter of the team; a bounce stays. Nothing here ever records
 * `declined`.
 */
export const confirmContactFormMarketing = (
  prisma: PrismaClient,
  submissionId: string,
  now: Date = new Date(),
): Promise<ContactFormMarketingConfirmation | null> => prisma.$transaction(async (tx) => {
  const row = await holdSubmission(tx, submissionId, true)
  if (!row) return null
  const outcome = outcomeOf(row.marketing)
  if (outcome !== 'confirmed') return standing(row, outcome)
  await tx.contactFormSubmission.update({
    where: { id: row.id }, data: { marketing: 'confirmed', marketingConfirmedAt: now },
  })
  if (row.subscriberListJoinedAt) await tx.newsletterSubscriberEvent.createMany({
    data: [{ contactSubmissionId: row.id, organizationId: row.organizationId, teamId: row.teamId }],
    skipDuplicates: true,
  })
  await tx.newsletterSuppression.deleteMany({
    where: {
      email: row.email,
      kind: 'unsubscribed',
      scopeKey: { in: [NEWSLETTER_ALL_LISTS, ...(row.listId ? [row.listId] : [])] },
      teamId: row.teamId,
    },
  })
  await enqueueNewsletterConsentWrite(tx, {
    at: now.toISOString(),
    email: row.email,
    source: 'contact_form',
    state: 'confirmed',
    submissionId: row.id,
    teamId: row.teamId,
  })
  return standing(row, 'confirmed')
})
