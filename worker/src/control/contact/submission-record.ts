import { Prisma, type PrismaClient } from '@prisma/client'
import { ContactFormValueSchema, type ContactFormValue } from '@nessie/schemas'
import { addContactListMembers, contactFormFields, contactFormRecordInput } from '@nessie/team-admin'

import type { FormIntake } from '../newsletter/intake-deepcrm.js'
import { formPhoneKey, signupRecordValues, type SignupRecordAuthority } from '../newsletter/signup-record-values.js'

/**
 * A contact form submission's CRM record (docs/standards/contact-forms.md):
 * what the record is made from when nobody has the address yet — the email
 * and the fields that name a property, as a signup's record is — and the one
 * place a written or matched record is noted on the submission and joins the
 * list the form filled when the submission was sent, through
 * `addContactListMembers`, the one membership writer.
 */

export type SubmissionForRecord = {
  createdAt: Date
  email: string
  form: { fields: Prisma.JsonValue; id: string; name: string }
  id: string
  listId: string | null
  /** When the CRM step was settled, whatever became of it. */
  recordSettledAt: Date | null
  teamId: string
  values: Prisma.JsonValue
}

export const SUBMISSION_FOR_RECORD = {
  createdAt: true,
  email: true,
  form: { select: { fields: true, id: true, name: true } },
  id: true,
  listId: true,
  recordSettledAt: true,
  teamId: true,
  values: true,
} satisfies Prisma.ContactFormSubmissionSelect

const valuesOf = (values: Prisma.JsonValue): Record<string, ContactFormValue> => {
  const read: Record<string, ContactFormValue> = {}
  if (!values || typeof values !== 'object' || Array.isArray(values)) return read
  for (const [tag, value] of Object.entries(values)) {
    const parsed = ContactFormValueSchema.safeParse(value)
    if (parsed.success) read[tag] = parsed.data
  }
  return read
}

/** The record the CRM is asked to make, in the authority's own attributes. */
export const submissionRecordValues = (
  authority: SignupRecordAuthority,
  submission: Pick<SubmissionForRecord, 'email' | 'values'> & { form: { fields: Prisma.JsonValue } },
): Record<string, unknown> => {
  const input = contactFormRecordInput(contactFormFields(submission.form), valuesOf(submission.values))
  return signupRecordValues(authority, input.fields, { email: submission.email, values: input.values })
}

/** The submission as the CRM is given it. It asserts no consent: writing in neither agrees to marketing nor declines it. */
export const submissionIntake = (authority: SignupRecordAuthority, submission: SubmissionForRecord): FormIntake => ({
  consentAt: null,
  data: submissionRecordValues(authority, submission),
  email: submission.email,
  form: { id: submission.form.id, kind: 'contact_form', name: submission.form.name },
  occurredAt: submission.createdAt.toISOString(),
  phoneKey: formPhoneKey(contactFormFields(submission.form)),
  rowId: submission.id,
})

/**
 * Written or matched: the submission names the record from then on, and the
 * record joins the submission's list in the same transaction. A submission that
 * already names a record keeps it; joining the list again changes nothing.
 */
export const settleSubmissionRecord = async (
  prisma: PrismaClient,
  submission: Pick<SubmissionForRecord, 'id' | 'listId'>,
  authorityId: string,
  recordId: string,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await tx.contactFormSubmission.updateMany({
      where: { id: submission.id, providerRecordId: null },
      data: { authorityId, providerRecordId: recordId, recordBlockedCode: null, recordSettledAt: new Date() },
    })
    if (submission.listId) {
      const added = await addContactListMembers(tx, {
        authorityId, listId: submission.listId, recordIds: [recordId], userId: null,
      })
      if (added > 0) {
        const row = await tx.contactFormSubmission.update({
          where: { id: submission.id }, data: { subscriberListJoinedAt: new Date() },
          select: { marketing: true, organizationId: true, teamId: true },
        })
        if (row.marketing === 'confirmed') await tx.newsletterSubscriberEvent.createMany({
          data: [{ contactSubmissionId: submission.id, organizationId: row.organizationId, teamId: row.teamId }],
          skipDuplicates: true,
        })
      }
    }
  })
}
