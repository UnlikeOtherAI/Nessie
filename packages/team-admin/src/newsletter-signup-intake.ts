import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC,
  NewsletterSignupConfirmationJobSchema,
  type NewsletterSignupConfirmationJob,
  type NewsletterSignupFlag,
  type NewsletterSignupFormPublic,
  type NewsletterSignupSource,
  type PublicFormLocation,
} from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import {
  newsletterSignupFormBlock,
  newsletterSignupFormFields,
  newsletterSignupFormInclude,
  newsletterSignupFormLanguage,
  type NewsletterSignupFormRow,
} from './newsletter-signup-forms.js'
import { enqueueNewsletterConsentWrite } from './newsletter-consent.js'
import { NEWSLETTER_ALL_LISTS } from './newsletter-suppression.js'
import { publicFormManagedChallenge, type PublicFormManagedChallenge } from './public-form-challenges.js'
import { publicFormLocationColumn } from './public-form-rows.js'

/**
 * What a signup form does for people with no session
 * (docs/standards/newsletter-signup-forms.md): the form as the world sees
 * it, a submit kept as one row per address, and the confirmation link that
 * makes the address the person's own. Nothing here reaches the CRM: the
 * record is written later, by a person of the team (the settle).
 */

/**
 * Queues the confirmation email for one signup. `count` is the row's
 * `confirmationCount` when it was asked for, and names the job, so a resend is
 * a job of its own and the worker sends nothing for an older one.
 */
export const enqueueNewsletterSignupConfirmation = (
  db: Pick<PrismaClient, '$executeRaw'>,
  job: NewsletterSignupConfirmationJob,
): Promise<boolean> => enqueueQueueJob(db, {
  idempotencyKey: `newsletter-signup-confirm:${job.signupId}:${job.count}`,
  maxAttempts: 20,
  payload: NewsletterSignupConfirmationJobSchema.parse(job),
  topic: NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC,
})

const publicFormInclude = {
  ...newsletterSignupFormInclude,
  team: {
    select: {
      name: true,
      newsletterSettings: { select: { challengeProvider: true, challengeSecretRef: true, challengeSiteKey: true } },
    },
  },
} satisfies Prisma.NewsletterSignupFormInclude

export type NewsletterSignupPublicForm = Prisma.NewsletterSignupFormGetPayload<{ include: typeof publicFormInclude }>

/**
 * The managed challenge the form asks, under the team's own site key: only
 * while the form says so and the team holds a provider's key and secret.
 */
export const newsletterSignupFormManagedChallenge = (
  row: NewsletterSignupPublicForm,
): PublicFormManagedChallenge | null =>
  publicFormManagedChallenge(row.challenge, row.team.newsletterSettings)

/** The form by its id alone, as a public address names it; null when it is not there. */
export const loadNewsletterSignupPublicForm = (
  db: NewsletterDb,
  formId: string,
): Promise<NewsletterSignupPublicForm | null> => db.newsletterSignupForm.findUnique({
  where: { id: formId },
  include: publicFormInclude,
})

/** The form as the embed, the hosted page and the confirmation pages draw it: nothing of the team's CRM. */
export const newsletterSignupFormPublicView = (row: NewsletterSignupPublicForm): NewsletterSignupFormPublic => {
  const managed = newsletterSignupFormManagedChallenge(row)
  return {
    accepting: newsletterSignupFormBlock(row) === null,
    buttonLabel: row.buttonLabel,
    challenge: managed ? { provider: managed.provider, siteKey: managed.siteKey } : null,
    description: row.description,
    fields: newsletterSignupFormFields(row).map(({ propertyKey: _hidden, ...field }) => field),
    id: row.id,
    language: newsletterSignupFormLanguage(row),
    style: row.style === 'horizontal' || row.style === 'unstyled' ? row.style : 'classic',
    successMessage: row.successMessage,
    brandName: row.title,
    title: row.title,
  }
}

/** What a submit that passed the form's own rules carries. */
export type NewsletterSignupIntake = {
  email: string
  /** What the request itself showed: a throwaway address, a very quick fill. `repeated` is added here. */
  flags: NewsletterSignupFlag[]
  /** The sender's address itself; null when the form does not record it. */
  ipAddress: string | null
  /** Roughly where it came from, looked up from the sender's address; null when the form does not record it. */
  location: PublicFormLocation | null
  /** The page's host, when the browser said where it was. */
  pageOrigin: string | null
  source: NewsletterSignupSource
  values: Record<string, string>
}

/**
 * What became of a submit: a confirmation email is on its way (`sent`); the
 * address is past that already (`already`); it had one too recently
 * (`tooMany`); or its mail bounced for good (`bounced`), so no email can
 * reach it.
 */
export type NewsletterSignupRecorded = 'already' | 'bounced' | 'sent' | 'tooMany'

const DONE = new Set(['added', 'blocked', 'confirmed'])
const REPEATED_MS = 24 * 60 * 60_000

/** A signup's own act: they gave the address, and have not pressed the link yet. */
const notConfirmed = (form: Pick<NewsletterSignupFormRow, 'id' | 'teamId'>, signupId: string, email: string) => ({
  at: new Date().toISOString(),
  email,
  formId: form.id,
  signupId,
  source: 'signup_form' as const,
  state: 'not_confirmed' as const,
  teamId: form.teamId,
})

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

/**
 * Keeps a submit as the form's one row for the address. A new address is a
 * `pending` row, a confirmation email and a consent write saying they have
 * not confirmed yet; a `pending` one takes the new values and another email;
 * an `expired` one was forgotten and starts again as a new signup; anybody
 * past that is told they are already in, and nothing changes. `allowEmail` is
 * asked only when an email would go, and a "no" changes nothing. An address
 * the team's mail bounced from for good is refused: the email could not reach
 * it.
 */
export const recordNewsletterSignup = async (
  prisma: PrismaClient,
  form: Pick<NewsletterSignupFormRow, 'id' | 'organizationId' | 'teamId'>,
  intake: NewsletterSignupIntake,
  allowEmail: () => Promise<boolean>,
): Promise<NewsletterSignupRecorded> => {
  const bounced = await prisma.newsletterSuppression.findFirst({
    where: { email: intake.email, kind: 'bounced', teamId: form.teamId },
    select: { id: true },
  })
  if (bounced) return 'bounced'
  const where = { formId_email: { email: intake.email, formId: form.id } }
  const existing = await prisma.newsletterSignup.findUnique({ where, select: { state: true } })
  if (existing && DONE.has(existing.state)) return 'already'
  if (!await allowEmail()) return 'tooMany'
  const values = intake.values as Prisma.InputJsonValue
  // An address that came to any of the team's forms in the last day, this one included, is worth a look.
  const seen = await prisma.newsletterSignup.count({
    where: { email: intake.email, teamId: form.teamId, updatedAt: { gte: new Date(Date.now() - REPEATED_MS) } },
  })
  const flags = [...new Set<NewsletterSignupFlag>([...intake.flags, ...(seen > 0 ? ['repeated' as const] : [])])]
  if (!existing) {
    try {
      return await prisma.$transaction(async (tx): Promise<NewsletterSignupRecorded> => {
        const row = await tx.newsletterSignup.create({
          data: {
            confirmationCount: 1,
            email: intake.email,
            flags,
            formId: form.id,
            ipAddress: intake.ipAddress,
            location: publicFormLocationColumn(intake.location),
            organizationId: form.organizationId,
            pageOrigin: intake.pageOrigin,
            source: intake.source,
            state: 'pending',
            teamId: form.teamId,
            values,
          },
          select: { id: true },
        })
        await enqueueNewsletterSignupConfirmation(tx, { count: 1, signupId: row.id })
        await enqueueNewsletterConsentWrite(tx, notConfirmed(form, row.id, intake.email))
        return 'sent'
      })
    } catch (error) {
      // The same address in the same moment, from another request: its row is the one to answer from.
      if (!isUniqueViolation(error)) throw error
    }
  }
  return prisma.$transaction(async (tx): Promise<NewsletterSignupRecorded> => {
    const [row] = await tx.$queryRaw<Array<{ confirmationCount: number; id: string; state: string }>>(Prisma.sql`
      SELECT id, state, confirmation_count AS "confirmationCount" FROM newsletter_signups
       WHERE form_id = ${form.id}::uuid AND email = ${intake.email}
       FOR UPDATE
    `)
    if (!row || DONE.has(row.state)) return 'already'
    const count = row.confirmationCount + 1
    await tx.newsletterSignup.update({
      where: { id: row.id },
      data: {
        confirmationCount: count,
        flags,
        ipAddress: intake.ipAddress,
        location: publicFormLocationColumn(intake.location),
        pageOrigin: intake.pageOrigin,
        source: intake.source,
        state: 'pending',
        values,
        // An expired signup was forgotten; signing up again starts a new one, with its own days to confirm.
        ...(row.state === 'expired' ? { claimedAt: null, confirmationSentAt: null, createdAt: new Date() } : {}),
      },
    })
    await enqueueNewsletterSignupConfirmation(tx, { count, signupId: row.id })
    if (row.state === 'expired') await enqueueNewsletterConsentWrite(tx, notConfirmed(form, row.id, intake.email))
    return 'sent'
  })
}

/**
 * Where a confirmation link stands: it just confirmed (`confirmed`), it was
 * pressed before or the person is past that (`already`), or the signup
 * expired. Null when the link names nobody.
 */
export type NewsletterSignupConfirmation = {
  email: string
  formId: string
  outcome: 'already' | 'confirmed' | 'expired'
  /** The form's own landing page for a confirmed person, when it has one. */
  redirectUrl: string | null
}

type Held = {
  email: string
  formId: string
  id: string
  listId: string | null
  redirectUrl: string | null
  state: string
  teamId: string
}

const holdSignup = async (db: NewsletterDb, signupId: string, lock: boolean): Promise<Held | null> => {
  const [row] = await db.$queryRaw<Held[]>(Prisma.sql`
    SELECT s.id, s.state, s.email, s.form_id AS "formId", s.team_id AS "teamId",
           f.list_id AS "listId", f.redirect_url AS "redirectUrl"
      FROM newsletter_signups s
      JOIN newsletter_signup_forms f ON f.id = s.form_id
     WHERE s.id = ${signupId}::uuid
     ${lock ? Prisma.sql`FOR UPDATE OF s` : Prisma.empty}
  `)
  return row ?? null
}

const confirmation = (row: Held, outcome: NewsletterSignupConfirmation['outcome']): NewsletterSignupConfirmation =>
  ({ email: row.email, formId: row.formId, outcome, redirectUrl: row.redirectUrl })

/** What pressing the link would do, changing nothing: a link checker's `HEAD`. */
export const peekNewsletterSignupConfirmation = async (
  db: NewsletterDb,
  signupId: string,
): Promise<NewsletterSignupConfirmation | null> => {
  const row = await holdSignup(db, signupId, false)
  if (!row) return null
  return confirmation(row, row.state === 'expired' ? 'expired' : row.state === 'pending' ? 'confirmed' : 'already')
}

/**
 * The person pressed the link: a `pending` signup is `confirmed`, and the
 * worker writes their consent, their record and their place on the list.
 * Confirming is also their own *Subscribe again*: it lifts the stops they
 * asked for on the form's list and on every newsletter of the team, as the
 * unsubscribe page's undo does; a bounce stays.
 */
export const confirmNewsletterSignup = (
  prisma: PrismaClient,
  signupId: string,
  now: Date = new Date(),
): Promise<NewsletterSignupConfirmation | null> => prisma.$transaction(async (tx) => {
  const row = await holdSignup(tx, signupId, true)
  if (!row) return null
  if (row.state === 'expired') return confirmation(row, 'expired')
  if (row.state !== 'pending') return confirmation(row, 'already')
  await tx.newsletterSignup.update({ where: { id: row.id }, data: { confirmedAt: now, state: 'confirmed' } })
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
    formId: row.formId,
    signupId: row.id,
    source: 'signup_form',
    state: 'confirmed',
    teamId: row.teamId,
  })
  return confirmation(row, 'confirmed')
})
