import { Prisma, type NewsletterSignup as SignupRow, type PrismaClient } from '@prisma/client'
import {
  NewsletterSignupBlockSchema,
  NewsletterSignupFlagSchema,
  NewsletterSignupStateSchema,
  type NewsletterSignup,
  type NewsletterSignupPage,
  type NewsletterSignupQuery,
} from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterScope, type NewsletterTeamScope } from './newsletter-errors.js'
import {
  loadNewsletterSignupForm,
  newsletterSignupFormFields,
  type NewsletterSignupFormRow,
} from './newsletter-signup-forms.js'
import { enqueueNewsletterSignupConfirmation } from './newsletter-signup-intake.js'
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
 * The people a form staged (docs/standards/newsletter-signup-forms.md):
 * the Signups tab's page of them, a pending person's confirmation email again,
 * and a row taken out.
 */

const signupNotFound = (): NewsletterError => new NewsletterError('NEWSLETTER_SIGNUP_NOT_FOUND', 'Signup not found')

/** The fields whose values are written to the CRM's name properties (`nameKeys`), in the form's order. */
const nameTagsOf = (form: Pick<NewsletterSignupFormRow, 'fields'>, nameKeys: readonly string[]): string[] =>
  publicFormNameTags(newsletterSignupFormFields(form), nameKeys)

const valuesOf = (row: SignupRow): Record<string, string> | null =>
  row.values && typeof row.values === 'object' && !Array.isArray(row.values)
    ? row.values as Record<string, string>
    : null

const signupView = (
  row: SignupRow,
  nameTags: readonly string[],
  authorities: Awaited<ReturnType<typeof publicFormAuthorities>> = new Map(),
): NewsletterSignup => {
  const blocked = NewsletterSignupBlockSchema.safeParse(row.blockedCode)
  const values = valuesOf(row)
  return {
    addedAt: row.addedAt?.toISOString() ?? null,
    blockedCode: row.state === 'blocked' && blocked.success ? blocked.data : null,
    confirmationSentAt: row.confirmationSentAt?.toISOString() ?? null,
    confirmedAt: row.confirmedAt?.toISOString() ?? null,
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
    name: publicFormTypedName(values, nameTags),
    pageOrigin: row.pageOrigin,
    record: publicFormRecordRef(row, authorities),
    source: row.source === 'hosted' ? 'hosted' : 'embed',
    state: NewsletterSignupStateSchema.parse(row.state),
    values,
  }
}

/**
 * A page of a form's people, newest first, paged by when they signed up and
 * then by id, so a page boundary stays put while people confirm. `q` finds an
 * address or what they typed as their name; `nameKeys` are the CRM properties
 * a person's name is kept in, which say which fields those are.
 */
export const listNewsletterSignups = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  formId: string,
  query: NewsletterSignupQuery,
  nameKeys: readonly string[],
): Promise<NewsletterSignupPage> => {
  const form = await loadNewsletterSignupForm(db, scope, formId)
  const nameTags = nameTagsOf(form, nameKeys)
  const search = publicFormSearch(query.q, nameTags)
  const conditions: Prisma.Sql[] = [
    Prisma.sql`s.form_id = ${form.id}::uuid`,
    ...(query.filter === 'all' ? [] : [Prisma.sql`s.state = ${query.filter}`]),
    ...(search ? [search] : []),
  ]
  const where = Prisma.join(conditions, ' AND ')
  const after = query.cursor ? decodePublicFormCursor(query.cursor, 'This page of signups is not one this list gave') : null
  const [page, [total]] = await Promise.all([
    db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT s.id FROM newsletter_signups s
       WHERE ${where}
       ${publicFormAfterCursor(after)}
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT ${query.limit + 1}
    `),
    db.$queryRaw<Array<{ total: number }>>(Prisma.sql`
      SELECT count(*)::int AS total FROM newsletter_signups s WHERE ${where}
    `),
  ])
  const ids = page.slice(0, query.limit).map((row) => row.id)
  const rows = await db.newsletterSignup.findMany({ where: { id: { in: ids } } })
  const byId = new Map(rows.map((row) => [row.id, row]))
  const ordered = ids.flatMap((id) => byId.get(id) ?? [])
  const authorities = await publicFormAuthorities(db, scope, ordered)
  const hasMore = page.length > query.limit
  const last = ordered.at(-1)
  return {
    meta: {
      hasMore, nextCursor: hasMore && last ? encodePublicFormCursor(last) : null, prevCursor: null,
      total: total?.total ?? 0,
    },
    rows: ordered.map((row) => signupView(row, nameTags, authorities)),
  }
}

const signupWhere = (scope: NewsletterTeamScope, formId: string, signupId: string): Prisma.NewsletterSignupWhereInput =>
  ({ formId, id: signupId, organizationId: scope.organizationId, teamId: scope.teamId })

/**
 * A pending person's confirmation email again, as somebody of the team asks:
 * one more confirmation, named by the new count, so the worker sends only the
 * newest. Anybody past pending has nothing to confirm.
 */
export const resendNewsletterSignupConfirmation = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  formId: string,
  signupId: string,
  nameKeys: readonly string[],
): Promise<NewsletterSignup> => {
  const form = await loadNewsletterSignupForm(prisma, scope, formId)
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.newsletterSignup.findFirst({
      where: signupWhere(scope, form.id, signupId), select: { id: true },
    })
    if (!row) throw signupNotFound()
    const [held] = await tx.$queryRaw<Array<{ confirmationCount: number; state: string }>>(Prisma.sql`
      SELECT state, confirmation_count AS "confirmationCount" FROM newsletter_signups WHERE id = ${row.id}::uuid FOR UPDATE
    `)
    if (held?.state !== 'pending') {
      throw new NewsletterError('NEWSLETTER_SIGNUP_NOT_PENDING', 'Only a signup waiting for its confirmation gets it again')
    }
    const count = held.confirmationCount + 1
    const saved = await tx.newsletterSignup.update({ where: { id: row.id }, data: { confirmationCount: count } })
    await enqueueNewsletterSignupConfirmation(tx, { count, signupId: row.id })
    return saved
  })
  return signupView(updated, nameTagsOf(form, nameKeys))
}

/** The row goes; a record already written to the CRM, and its place on the list, stay. */
export const deleteNewsletterSignup = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  formId: string,
  signupId: string,
): Promise<void> => {
  const deleted = await prisma.newsletterSignup.deleteMany({ where: signupWhere(scope, formId, signupId) })
  if (deleted.count === 0) throw signupNotFound()
}
