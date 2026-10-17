import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import type { safeFetch } from '@nessie/runtime'
import {
  UiLanguageSchema,
  renderContactFormNotifyEmail,
  type ContactFormValue,
  type NewsletterSignupBlock,
} from '@nessie/schemas'
import { contactFormFields, publicFormAuthorityNameKeys, publicFormNameTags, publicFormTypedName } from '@nessie/team-admin'
import { z } from 'zod'

import type { DeepCrmSubjectCallFor } from '../newsletter/consent-deepcrm.js'
import { readConsentAuthority, writeCrmConsent, type ConsentAuthority } from '../newsletter/consent-write.js'
import { mailboxDomainOf } from '../newsletter/mailbox-send.js'
import { newsletterSignupRetryMs } from '../newsletter/pacing.js'
import { sendSubmissionEmail, submissionRetryError, type SubmissionEmailDeps } from './submission-email.js'
import {
  SUBMISSION_FOR_RECORD,
  settleSubmissionRecord,
  submissionRecordValues,
  type SubmissionForRecord,
} from './submission-record.js'

/**
 * One `contact.form-submitted` job (docs/standards/contact-forms.md → "After
 * a submit"): the person's CRM record written or matched, as a signup's
 * confirmation writes it — the email, and the fields that name a property —
 * and on the form's list; then the team told, through the form's notify
 * mailbox, with every answer and a Reply-To of the person who wrote.
 *
 * The record asserts no consent: writing in is neither agreeing to marketing
 * nor declining it. Each step is settled on the row, so a retry does only what
 * is left; a CRM that does not answer and a mailbox that cannot send are asked
 * again together, for a day.
 */

export type FormSubmittedDeps = SubmissionEmailDeps & {
  deepCrmCall: DeepCrmSubjectCallFor
  hubSpotFetch?: typeof safeFetch
  resolveSecret: (ref: string) => Promise<string | null>
}

const JobSchema = z.object({ submissionId: z.string().uuid(), teamId: z.string().uuid() }).strict()

type Submission = SubmissionForRecord & {
  form: SubmissionForRecord['form'] & {
    language: string; notifyConnectionId: string | null; organizationId: string; teamId: string; title: string
  }
  marketing: string
  notifiedAt: Date | null
  notifySkipped: string | null
  organizationId: string
  recordSettledAt: Date | null
  team: { name: string }
}

const readSubmission = (prisma: PrismaClient, submissionId: string): Promise<Submission | null> =>
  prisma.contactFormSubmission.findUnique({
    where: { id: submissionId },
    select: {
      ...SUBMISSION_FOR_RECORD,
      form: {
        select: {
          fields: true, language: true, listId: true, notifyConnectionId: true, organizationId: true, teamId: true,
          title: true,
        },
      },
      marketing: true, notifiedAt: true, notifySkipped: true, organizationId: true, recordSettledAt: true,
      team: { select: { name: true } },
    },
  })

/** One key per submission and what it asks, so a retry of the same write is one write. */
const recordKey = (submissionId: string, create: Record<string, unknown>): string =>
  `nessie-contact-${createHash('sha256').update(JSON.stringify([submissionId, create])).digest('hex').slice(0, 40)}`

const blockRecord = async (prisma: PrismaClient, submissionId: string, code: NewsletterSignupBlock): Promise<void> => {
  await prisma.contactFormSubmission.updateMany({
    where: { id: submissionId, recordSettledAt: null },
    data: { recordBlockedCode: code, recordSettledAt: new Date() },
  })
}

/** The CRM step: written or matched and on the list, refused, nothing to write to, or `later`. */
const writeRecord = async (
  deps: FormSubmittedDeps,
  submission: Submission,
  authority: ConsentAuthority | null,
  attempt: number,
): Promise<'done' | 'later'> => {
  const { prisma } = deps
  if (!authority) {
    // A team with no CRM keeps the submission, and nobody's record.
    await prisma.contactFormSubmission.updateMany({
      where: { id: submission.id, recordSettledAt: null }, data: { recordSettledAt: new Date() },
    })
    return 'done'
  }
  const create = submissionRecordValues(authority, submission)
  const answer = await writeCrmConsent(deps, authority, {
    at: submission.createdAt.toISOString(),
    create,
    email: submission.email,
    idempotencyKey: recordKey(submission.id, create),
    recordOnly: true,
    source: 'contact_form',
    state: 'not_confirmed',
  })
  if (answer.kind === 'unavailable') {
    if (newsletterSignupRetryMs(attempt) !== null) return 'later'
    console.warn(`[worker.contact] submission ${submission.id}: no CRM record after a day (${answer.reason})`)
    await blockRecord(prisma, submission.id, 'unavailable')
    return 'done'
  }
  if (answer.kind === 'refused') {
    await blockRecord(prisma, submission.id, answer.refusal)
    return 'done'
  }
  // Asked to make the record and answered with none: the CRM would not take what was written.
  if (!answer.recordId) {
    await blockRecord(prisma, submission.id, 'invalid')
    return 'done'
  }
  await settleSubmissionRecord(prisma, submission, authority.id, answer.recordId)
  return 'done'
}

const valuesOf = (values: unknown): Record<string, ContactFormValue> =>
  values && typeof values === 'object' && !Array.isArray(values) ? values as Record<string, ContactFormValue> : {}

/** The team's note: the answers under their labels, sent to the notify mailbox itself, a reply going to the person. */
const tellTeam = (
  deps: FormSubmittedDeps,
  submission: Submission,
  authority: ConsentAuthority | null,
  attempt: number,
) => {
  const fields = contactFormFields(submission.form)
  const values = valuesOf(submission.values)
  const nameTags = publicFormNameTags(fields, authority ? publicFormAuthorityNameKeys(authority) : [])
  const rendered = renderContactFormNotifyEmail({
    email: submission.email,
    fields,
    formTitle: submission.form.title,
    language: UiLanguageSchema.parse(submission.form.language),
    marketing: submission.marketing !== 'none',
    name: publicFormTypedName(values, nameTags),
    values,
  })
  // A From name is one header line.
  const teamName = submission.team.name.replace(/\s+/g, ' ').trim()
  return sendSubmissionEmail(deps, {
    attempt,
    kind: 'notify',
    message: (sender) => ({
      fromName: teamName || null,
      html: rendered.html,
      messageId: `contact-${submission.id}@${mailboxDomainOf(sender.connection.address)}`,
      replyTo: submission.email,
      subject: rendered.subject,
      text: rendered.text,
      to: [sender.connection.address],
    }),
    owner: {
      organizationId: submission.form.organizationId,
      senderConnectionId: submission.form.notifyConnectionId,
      teamId: submission.form.teamId,
    },
    submissionId: submission.id,
  })
}

export const handleContactFormSubmitted = async (
  deps: FormSubmittedDeps,
  payload: unknown,
  run: { attempt: number },
): Promise<void> => {
  const job = JobSchema.parse(payload)
  const submission = await readSubmission(deps.prisma, job.submissionId)
  // Deleted since, or not this team's.
  if (!submission || submission.teamId !== job.teamId) return
  const authority = await readConsentAuthority(deps.prisma, submission.teamId)
  const crm = submission.recordSettledAt ? 'done' : await writeRecord(deps, submission, authority, run.attempt)
  const mail = submission.notifiedAt || submission.notifySkipped
    ? 'done' : await tellTeam(deps, submission, authority, run.attempt)
  if (crm === 'later' || mail === 'later') {
    const retry = submissionRetryError(run.attempt, crm === 'later' ? 'crm_unavailable' : 'mail_not_now')
    if (retry) throw retry
  }
}
