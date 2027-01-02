import { Prisma, type PrismaClient } from '@prisma/client'
import { QueueRetryAfterError, type safeFetch } from '@nessie/runtime'
import {
  NewsletterSignupFieldsSchema,
  type NewsletterConsentWriteJob,
  type NewsletterSignupBlock,
} from '@nessie/schemas'
import { addContactListMembers } from '@nessie/team-admin'
import { z } from 'zod'

import {
  SUBMISSION_FOR_RECORD,
  settleSubmissionRecord,
  submissionIntake,
  submissionRecordValues,
  type SubmissionForRecord,
} from '../contact/submission-record.js'
import { consentIdempotencyKey, type ConsentAnswer, type ConsentWrite } from './consent-crm.js'
import { writeDeepCrmConsent } from './consent-deepcrm.js'
import type { DeepCrmSubjectCallFor } from './deepcrm-subject.js'
import { submitFormIntake, type FormIntake, type IntakeAnswer } from './intake-deepcrm.js'
import { newsletterSignupRetryMs } from './pacing.js'
import { formPhoneKey, signupRecordName, signupRecordValues } from './signup-record-values.js'

/**
 * One `newsletter.consent-write` job: a person's marketing consent written
 * into their team's CRM on their own act — a signup, its confirmation, an
 * unsubscribe from everything, a subscribe again — and, for a signup, the
 * record it made and the list it joins (docs/standards/newsletter.md →
 * "Signup forms").
 *
 * A team with no CRM has nothing to write to and no list members either, so
 * its job does nothing. A job that names a signup acts only on the row it
 * expects — `pending` for the signup, `confirmed` for its confirmation — so a
 * late job never takes a row back: a signup's write once it is confirmed, or
 * a confirmation's once it is added, does nothing. A CRM that does not answer
 * is asked again, a minute later and doubling, for a day; then the signup is
 * `blocked` as `unavailable`. A contact form's confirmed marketing tick box
 * names its submission: its record is made from the submission when nobody
 * has the address yet, and joins the form's list
 * (docs/standards/contact-forms.md).
 */

export type ConsentWriteDeps = {
  prisma: PrismaClient
  /** DeepCRM's subject-attested call for a team (`consent-deepcrm.ts`). */
  deepCrmCall: DeepCrmSubjectCallFor
  /** Historical adapter seam; automatic CRM writes never read HubSpot credentials. */
  resolveSecret: (ref: string) => Promise<string | null>
  hubSpotFetch?: typeof safeFetch
}

const ValuesSchema = z.record(z.string(), z.string())

export type ConsentAuthority = Prisma.CommsCrmAuthorityGetPayload<{
  select: {
    connectionRef: true; displayNameAttribute: true; emailAttribute: true; externalOrgId: true
    externalTeamId: true; id: true; objectType: true; provider: true
  }
}>

type Signup = {
  createdAt: Date
  email: string
  fields: z.infer<typeof NewsletterSignupFieldsSchema>
  form: { id: string; name: string }
  id: string
  listId: string | null
  organizationId: string
  /** The CRM record the signup already made or matched. */
  providerRecordId: string | null
  teamId: string
  /** The state the job expects the row in, and the only one it moves it from. */
  state: 'confirmed' | 'pending'
  values: Record<string, string>
}

/** The team's CRM authority, which decides where consent and a form's record are written; null when it has none. */
export const readConsentAuthority = (prisma: PrismaClient, teamId: string): Promise<ConsentAuthority | null> =>
  prisma.commsCrmAuthority.findFirst({
    where: { teamId },
    select: {
      connectionRef: true, displayNameAttribute: true, emailAttribute: true, externalOrgId: true,
      externalTeamId: true, id: true, objectType: true, provider: true,
    },
  })

/** The signup the job settles, in the state the job expects; null when it is gone, another's, or moved on. */
const readSignup = async (prisma: PrismaClient, job: NewsletterConsentWriteJob): Promise<Signup | null> => {
  if (!job.signupId) return null
  const expected = job.state === 'confirmed' ? 'confirmed' : 'pending'
  const row = await prisma.newsletterSignup.findUnique({
    where: { id: job.signupId },
    select: {
      createdAt: true, email: true, id: true, organizationId: true, providerRecordId: true, state: true, teamId: true,
      values: true,
      form: { select: { fields: true, id: true, listId: true, name: true } },
    },
  })
  if (!row || row.teamId !== job.teamId || row.email !== job.email || row.state !== expected) return null
  const fields = NewsletterSignupFieldsSchema.safeParse(row.form.fields)
  if (!fields.success) throw new Error(`Signup form fields of signup ${row.id} do not parse.`)
  const values = ValuesSchema.safeParse(row.values ?? {})
  return {
    createdAt: row.createdAt, email: row.email, fields: fields.data, form: { id: row.form.id, name: row.form.name },
    id: row.id, listId: row.form.listId, organizationId: row.organizationId, providerRecordId: row.providerRecordId,
    teamId: row.teamId, state: expected,
    values: values.success ? values.data : {},
  }
}

/** Write through DeepCRM's subject-attested call; legacy HubSpot authorities refuse. */
export const writeCrmConsent = async (
  deps: Pick<ConsentWriteDeps, 'deepCrmCall' | 'hubSpotFetch' | 'resolveSecret'>,
  authority: ConsentAuthority,
  write: ConsentWrite,
): Promise<ConsentAnswer> => {
  if (authority.provider === 'deepcrm') return writeDeepCrmConsent(deps.deepCrmCall, authority, write)
  return { kind: 'unavailable', reason: 'HubSpot is an agent connector, not CRM storage' }
}

/** What a person submitted through a form, written through DeepCRM's intake; legacy HubSpot authorities refuse. */
export const submitToCrm = async (
  deps: Pick<ConsentWriteDeps, 'deepCrmCall'>,
  authority: ConsentAuthority,
  intake: FormIntake,
): Promise<IntakeAnswer> => {
  if (authority.provider === 'deepcrm') return submitFormIntake(deps.deepCrmCall, authority, intake)
  return { kind: 'unavailable', reason: 'HubSpot is an agent connector, not CRM storage' }
}

const recordRef = (authorityId: string, recordId: string | null) =>
  (recordId ? { authorityId, providerRecordId: recordId } : {})

const blockSignup = async (
  prisma: PrismaClient,
  signup: Signup,
  code: NewsletterSignupBlock,
  ref: { authorityId?: string; providerRecordId?: string } = {},
): Promise<void> => {
  await prisma.newsletterSignup.updateMany({
    where: { id: signup.id, state: signup.state },
    data: { blockedCode: code, state: 'blocked', ...ref },
  })
}

/** The submission a confirmed marketing tick box names, while it is this team's and still confirmed. */
const readSubmission = async (
  prisma: PrismaClient,
  job: NewsletterConsentWriteJob,
): Promise<SubmissionForRecord | null> => {
  if (!job.submissionId || job.state !== 'confirmed') return null
  const row = await prisma.contactFormSubmission.findUnique({
    where: { id: job.submissionId }, select: { ...SUBMISSION_FOR_RECORD, marketing: true },
  })
  return row && row.teamId === job.teamId && row.email === job.email && row.marketing === 'confirmed' ? row : null
}

/** Confirmed and written: on the form's list, and the row names the record and keeps none of what was typed. */
const addSignup = async (
  prisma: PrismaClient,
  signup: Signup & { listId: string },
  authorityId: string,
  recordId: string,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const moved = await tx.newsletterSignup.updateMany({
      where: { id: signup.id, state: 'confirmed' },
      data: {
        addedAt: new Date(), addedByUserId: null, authorityId, blockedCode: null, providerRecordId: recordId,
        state: 'added', values: Prisma.DbNull,
      },
    })
    if (moved.count !== 1) return
    const added = await addContactListMembers(tx, {
      authorityId, listId: signup.listId, recordIds: [recordId], userId: null,
    })
    if (added > 0) await tx.newsletterSubscriberEvent.create({ data: {
      signupId: signup.id, organizationId: signup.organizationId, teamId: signup.teamId,
    } })
  })
}

/** The signup as the CRM is given it; signing up asserts `not_confirmed`, and its confirmation is a write of its own. */
const signupIntake = (authority: ConsentAuthority, signup: Signup, consentAt: string | null): FormIntake => ({
  consentAt,
  data: signupRecordValues(authority, signup.fields, { email: signup.email, values: signup.values }),
  email: signup.email,
  form: { id: signup.form.id, kind: 'signup_form', name: signup.form.name },
  occurredAt: consentAt ?? signup.createdAt.toISOString(),
  phoneKey: formPhoneKey(signup.fields),
  rowId: signup.id,
})

/** The CRM did not answer: ask the queue to come back, or, after a day, say so and return. */
const askAgain = (job: NewsletterConsentWriteJob, attempt: number, reason: string): void => {
  const waitMs = newsletterSignupRetryMs(attempt)
  if (waitMs !== null) {
    throw new QueueRetryAfterError('The CRM did not take the consent write.', waitMs, {
      reason: 'newsletter_consent_crm_unavailable',
    })
  }
  console.warn(`[worker.newsletter] consent for team ${job.teamId} not written after a day: ${reason}`)
}

/** A signup's own write: the person made or matched, not confirmed, and named on the row that waits for the link. */
const writeSignedUp = async (
  deps: ConsentWriteDeps, authority: ConsentAuthority, signup: Signup, job: NewsletterConsentWriteJob, attempt: number,
): Promise<void> => {
  const answer = await submitToCrm(deps, authority, signupIntake(authority, signup, job.at))
  if (answer.kind === 'unavailable') {
    askAgain(job, attempt, answer.reason)
    return blockSignup(deps.prisma, signup, 'unavailable')
  }
  if (answer.kind === 'refused') return blockSignup(deps.prisma, signup, answer.refusal)
  // Undecided: the confirmation finds or makes the person by the address it proves.
  if (answer.kind === 'undecided') return
  await deps.prisma.newsletterSignup.updateMany({
    where: { id: signup.id, state: 'pending' }, data: recordRef(authority.id, answer.recordId),
  })
}

/** The link pressed: consent confirmed on the person, who joins the form's list. */
const writeConfirmed = async (
  deps: ConsentWriteDeps, authority: ConsentAuthority, signup: Signup, job: NewsletterConsentWriteJob, attempt: number,
): Promise<void> => {
  const { prisma } = deps
  // Confirmed before its own write got through, which then finds the row moved on: what they typed goes first.
  if (!signup.providerRecordId) {
    const submitted = await submitToCrm(deps, authority, signupIntake(authority, signup, null))
    if (submitted.kind === 'refused') return blockSignup(prisma, signup, submitted.refusal)
    if (submitted.kind === 'unavailable') {
      askAgain(job, attempt, submitted.reason)
      return blockSignup(prisma, signup, 'unavailable')
    }
  }
  const values = signupRecordValues(authority, signup.fields, { email: signup.email, values: signup.values })
  const answer = await writeCrmConsent(deps, authority, consentOf(job, signupRecordName(authority, values)))
  if (answer.kind === 'unavailable') {
    askAgain(job, attempt, answer.reason)
    return blockSignup(prisma, signup, 'unavailable')
  }
  if (answer.kind === 'refused') return blockSignup(prisma, signup, answer.refusal)
  // Asked to make the record and answered with none: the CRM would not take what was typed.
  if (!answer.recordId) return blockSignup(prisma, signup, 'invalid')
  if (!signup.listId) return blockSignup(prisma, signup, 'noList', recordRef(authority.id, answer.recordId))
  await addSignup(prisma, { ...signup, listId: signup.listId }, authority.id, answer.recordId)
}

const consentOf = (job: NewsletterConsentWriteJob, create: Record<string, unknown> | null): ConsentWrite => ({
  at: job.at, create, email: job.email, idempotencyKey: consentIdempotencyKey(job), source: job.source, state: job.state,
})

/** Consent with no signup behind it: an unsubscribe, a subscribe again, or a contact form's confirmed tick box. */
const writeConsentAlone = async (
  deps: ConsentWriteDeps, authority: ConsentAuthority, submission: SubmissionForRecord | null,
  job: NewsletterConsentWriteJob, attempt: number,
): Promise<void> => {
  // Confirmed before the submission's own write got through: what they typed goes first, or it would be settled without.
  if (submission && !submission.recordSettledAt) {
    const submitted = await submitToCrm(deps, authority, submissionIntake(authority, submission))
    if (submitted.kind === 'unavailable') return askAgain(job, attempt, submitted.reason)
  }
  const create = submission ? signupRecordName(authority, submissionRecordValues(authority, submission)) : null
  const answer = await writeCrmConsent(deps, authority, consentOf(job, create))
  if (answer.kind === 'unavailable') return askAgain(job, attempt, answer.reason)
  if (answer.kind === 'refused') {
    console.warn(`[worker.newsletter] the CRM of team ${job.teamId} refused a ${job.source} consent write`
      + ` (${answer.refusal})`)
  } else if (submission && answer.recordId) {
    await settleSubmissionRecord(deps.prisma, submission, authority.id, answer.recordId)
  }
}

export const writeNewsletterConsent = async (
  deps: ConsentWriteDeps,
  job: NewsletterConsentWriteJob,
  run: { attempt: number },
): Promise<void> => {
  const { prisma } = deps
  const authority = await readConsentAuthority(prisma, job.teamId)
  if (!authority) return
  // An unsubscribe or a subscribe again writes consent alone; so would a decline that named a signup.
  if (job.signupId && job.state !== 'declined') {
    const signup = await readSignup(prisma, job)
    if (!signup) return
    const write = signup.state === 'pending' ? writeSignedUp : writeConfirmed
    return write(deps, authority, signup, job, run.attempt)
  }
  const submission = await readSubmission(prisma, job)
  if (job.submissionId && !submission) return
  return writeConsentAlone(deps, authority, submission, job, run.attempt)
}
