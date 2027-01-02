import { Prisma, type ContactFormSubmission as SubmissionRow, type PrismaClient } from '@prisma/client'
import {
  CONTACT_FORM_SUBMISSION_FILTERS,
  ContactFormMarketingSchema,
  ContactFormValueSchema,
  NewsletterSignupFlagSchema,
  type ContactFormSubmission,
  type ContactFormSubmissionFilter,
  type ContactFormSubmissionPage,
  type ContactFormSubmissionQuery,
  type ContactFormValue,
} from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterScope, type NewsletterTeamScope } from './newsletter-errors.js'
import { contactFormFields, loadContactForm, type ContactFormRow } from './contact-forms.js'
import {
  decodePublicFormCursor,
  encodePublicFormCursor,
  publicFormAfterCursor,
  publicFormAuthorities,
  publicFormLocation,
  publicFormNameTags,
  publicFormRecordRef,
  publicFormSearch,
  publicFormTypedName,
} from './public-form-rows.js'

/**
 * What a contact form kept (docs/standards/contact-forms.md → "Routes"): the
 * Submissions tab's page of them, one opened and marked read, and one taken
 * out. The submissions are the team's, as the form is.
 */

const submissionNotFound = (): NewsletterError =>
  new NewsletterError('CONTACT_FORM_SUBMISSION_NOT_FOUND', 'Submission not found')

const valuesOf = (row: SubmissionRow): Record<string, ContactFormValue> => {
  const values: Record<string, ContactFormValue> = {}
  if (!row.values || typeof row.values !== 'object' || Array.isArray(row.values)) return values
  for (const [tag, value] of Object.entries(row.values)) {
    const parsed = ContactFormValueSchema.safeParse(value)
    if (parsed.success) values[tag] = parsed.data
  }
  return values
}

const submissionView = (
  row: SubmissionRow,
  nameTags: readonly string[],
  authorities: Awaited<ReturnType<typeof publicFormAuthorities>>,
): ContactFormSubmission => {
  const values = valuesOf(row)
  return {
    createdAt: row.createdAt.toISOString(),
    email: row.email,
    flags: row.flags.flatMap((flag) => {
      const parsed = NewsletterSignupFlagSchema.safeParse(flag)
      return parsed.success ? [parsed.data] : []
    }),
    formId: row.formId,
    id: row.id,
    ipAddress: row.ipAddress,
    location: publicFormLocation(row),
    marketing: ContactFormMarketingSchema.parse(row.marketing),
    name: publicFormTypedName(values, nameTags),
    pageOrigin: row.pageOrigin,
    readAt: row.readAt?.toISOString() ?? null,
    record: publicFormRecordRef(row, authorities),
    source: row.source === 'page' || row.source === 'api' ? row.source : 'embed',
    values,
  }
}

/** The fields written to the CRM's name properties (`nameKeys`), which say whose name a submission carries. */
const nameTagsOf = (form: Pick<ContactFormRow, 'fields'>, nameKeys: readonly string[]): string[] =>
  publicFormNameTags(contactFormFields(form), nameKeys)

const filterSql = (filter: ContactFormSubmissionFilter): Prisma.Sql | null =>
  filter === 'unread' ? Prisma.sql`s.read_at IS NULL`
    : filter === 'marketing' ? Prisma.sql`s.marketing <> 'none'`
      : null

/**
 * A page of a form's submissions, newest first, paged by when they came and
 * then by id. `q` finds an address or what was typed as the name; `nameKeys`
 * are the CRM properties a person's name is kept in, which say which fields
 * those are. The strip's counts are the form's, whatever the search.
 */
export const listContactFormSubmissions = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  formId: string,
  query: ContactFormSubmissionQuery,
  nameKeys: readonly string[],
): Promise<ContactFormSubmissionPage> => {
  const form = await loadContactForm(db, scope, formId)
  const nameTags = nameTagsOf(form, nameKeys)
  const filter = filterSql(query.filter)
  const search = publicFormSearch(query.q, nameTags)
  const where = Prisma.join([
    Prisma.sql`s.form_id = ${form.id}::uuid`,
    ...(filter ? [filter] : []),
    ...(search ? [search] : []),
  ], ' AND ')
  const after = query.cursor
    ? decodePublicFormCursor(query.cursor, 'This page of submissions is not one this list gave') : null
  const [page, [total], [strip]] = await Promise.all([
    db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT s.id FROM contact_form_submissions s
       WHERE ${where}
       ${publicFormAfterCursor(after)}
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT ${query.limit + 1}
    `),
    db.$queryRaw<Array<{ total: number }>>(Prisma.sql`
      SELECT count(*)::int AS total FROM contact_form_submissions s WHERE ${where}
    `),
    db.$queryRaw<Array<Record<ContactFormSubmissionFilter, number>>>(Prisma.sql`
      SELECT count(*)::int AS "all",
             count(*) FILTER (WHERE s.read_at IS NULL)::int AS unread,
             count(*) FILTER (WHERE s.marketing <> 'none')::int AS marketing
        FROM contact_form_submissions s WHERE s.form_id = ${form.id}::uuid
    `),
  ])
  const ids = page.slice(0, query.limit).map((row) => row.id)
  const rows = await db.contactFormSubmission.findMany({ where: { id: { in: ids } } })
  const byId = new Map(rows.map((row) => [row.id, row]))
  const ordered = ids.flatMap((id) => byId.get(id) ?? [])
  const authorities = await publicFormAuthorities(db, scope, ordered)
  const last = ordered.at(-1)
  return {
    meta: {
      counts: Object.fromEntries(CONTACT_FORM_SUBMISSION_FILTERS.map((key) => [key, strip?.[key] ?? 0])),
      nextCursor: page.length > query.limit && last ? encodePublicFormCursor(last) : null,
      total: total?.total ?? 0,
    },
    submissions: ordered.map((row) => submissionView(row, nameTags, authorities)),
  }
}

const submissionWhere = (
  scope: NewsletterTeamScope, formId: string, submissionId: string,
): Prisma.ContactFormSubmissionWhereInput =>
  ({ formId, id: submissionId, organizationId: scope.organizationId, teamId: scope.teamId })

const viewOne = async (
  db: NewsletterDb, scope: NewsletterTeamScope, form: ContactFormRow, row: SubmissionRow, nameKeys: readonly string[],
): Promise<ContactFormSubmission> =>
  submissionView(row, nameTagsOf(form, nameKeys), await publicFormAuthorities(db, scope, [row]))

/** One submission of the form, as it stands. */
export const readContactFormSubmission = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  formId: string,
  submissionId: string,
  nameKeys: readonly string[],
): Promise<ContactFormSubmission> => {
  const form = await loadContactForm(db, scope, formId)
  const row = await db.contactFormSubmission.findFirst({ where: submissionWhere(scope, form.id, submissionId) })
  if (!row) throw submissionNotFound()
  return viewOne(db, scope, form, row, nameKeys)
}

/**
 * Somebody of the team opened it: it is read from then on, by whoever opened
 * it first. Opening it again changes nothing, and nothing makes it unread.
 */
export const markContactFormSubmissionRead = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  formId: string,
  submissionId: string,
  nameKeys: readonly string[],
  now: Date = new Date(),
): Promise<ContactFormSubmission> => {
  const form = await loadContactForm(prisma, scope, formId)
  const where = submissionWhere(scope, form.id, submissionId)
  await prisma.contactFormSubmission.updateMany({
    where: { ...where, readAt: null }, data: { readAt: now, readByUserId: scope.userId },
  })
  const row = await prisma.contactFormSubmission.findFirst({ where })
  if (!row) throw submissionNotFound()
  return viewOne(prisma, scope, form, row, nameKeys)
}

/** The submission goes, with what it held; a record already written to the CRM, and its place on the list, stay. */
export const deleteContactFormSubmission = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  formId: string,
  submissionId: string,
): Promise<void> => {
  const form = await loadContactForm(prisma, scope, formId)
  const deleted = await prisma.contactFormSubmission.deleteMany({
    where: submissionWhere(scope, form.id, submissionId),
  })
  if (deleted.count === 0) throw submissionNotFound()
}
