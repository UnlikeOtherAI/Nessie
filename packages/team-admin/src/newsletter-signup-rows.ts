import { Prisma, type NewsletterSignup as SignupRow, type PrismaClient } from '@prisma/client'
import {
  NewsletterSignupBlockSchema,
  NewsletterSignupStateSchema,
  type NewsletterSignup,
  type NewsletterSignupBlock,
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

/**
 * The people a form staged (docs/standards/newsletter.md → "Signup forms"):
 * the Signups tab's page of them, a pending person's confirmation email again,
 * a row taken out, and the steps the settle takes on each confirmed one.
 */

const signupNotFound = (): NewsletterError => new NewsletterError('NEWSLETTER_SIGNUP_NOT_FOUND', 'Signup not found')

const encodeCursor = (row: { createdAt: Date; id: string }): string =>
  Buffer.from(JSON.stringify({ c: row.createdAt.toISOString(), i: row.id }), 'utf8').toString('base64url')

const decodeCursor = (cursor: string): { createdAt: Date; id: string } => {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    const { c, i } = (value ?? {}) as { c?: unknown; i?: unknown }
    const createdAt = typeof c === 'string' ? new Date(c) : null
    if (createdAt && Number.isFinite(createdAt.getTime()) && typeof i === 'string' && /^[0-9a-f-]{36}$/.test(i)) {
      return { createdAt, id: i }
    }
  } catch { /* answered below */ }
  throw new NewsletterError('VALIDATION_ERROR', 'This page of signups is not one this list gave')
}

/** The fields whose values are written to the CRM's name properties (`nameKeys`), in the form's order. */
const nameTagsOf = (form: Pick<NewsletterSignupFormRow, 'fields'>, nameKeys: readonly string[]): string[] =>
  newsletterSignupFormFields(form)
    .filter((field) => field.kind === 'text' && nameKeys.includes(field.propertyKey))
    .map((field) => field.tag)

/** What they typed into the fields written to the CRM's name property, joined in field order. */
const typedName = (values: Record<string, string> | null, nameTags: readonly string[]): string =>
  values ? nameTags.map((tag) => values[tag]?.trim() ?? '').filter(Boolean).join(' ') : ''

const valuesOf = (row: SignupRow): Record<string, string> | null =>
  row.values && typeof row.values === 'object' && !Array.isArray(row.values)
    ? row.values as Record<string, string>
    : null

type AuthorityRef = { externalTeamId: string | null; id: string; provider: 'deepcrm' | 'hubspot'; teamId: string }

const signupView = (row: SignupRow, nameTags: readonly string[], authority: AuthorityRef | undefined): NewsletterSignup => {
  const blocked = NewsletterSignupBlockSchema.safeParse(row.blockedCode)
  const values = valuesOf(row)
  return {
    addedAt: row.addedAt?.toISOString() ?? null,
    blockedCode: row.state === 'blocked' && blocked.success ? blocked.data : null,
    confirmationSentAt: row.confirmationSentAt?.toISOString() ?? null,
    confirmedAt: row.confirmedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    email: row.email,
    formId: row.formId,
    id: row.id,
    name: typedName(values, nameTags),
    pageOrigin: row.pageOrigin,
    // The address the Contacts pages use for a record (`contactRecordKey`).
    record: authority && row.providerRecordId
      ? { provider: authority.provider, recordId: row.providerRecordId, teamKey: authority.externalTeamId ?? authority.teamId }
      : null,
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
  // What a person typed is text: `%`, `_` and `\` are LIKE's own, and are matched as themselves.
  const search = query.q?.trim() ? `%${query.q.trim().replace(/[\\%_]/g, '\\$&')}%` : null
  const conditions: Prisma.Sql[] = [
    Prisma.sql`s.form_id = ${form.id}::uuid`,
    ...(query.filter === 'all' ? [] : [Prisma.sql`s.state = ${query.filter}`]),
    ...(search ? [Prisma.sql`(s.email ILIKE ${search} OR EXISTS (
      SELECT 1 FROM jsonb_each_text(CASE WHEN jsonb_typeof(s.values) = 'object' THEN s.values ELSE '{}'::jsonb END) typed
       WHERE typed.key IN (${nameTags.length > 0 ? Prisma.join(nameTags) : Prisma.sql`NULL`})
         AND typed.value ILIKE ${search}))`] : []),
  ]
  const where = Prisma.join(conditions, ' AND ')
  const after = query.cursor ? decodeCursor(query.cursor) : null
  const [page, [total]] = await Promise.all([
    db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT s.id FROM newsletter_signups s
       WHERE ${where}
       ${after ? Prisma.sql`AND (s.created_at, s.id)
         < ((${after.createdAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'), ${after.id}::uuid)` : Prisma.empty}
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
  const authorityIds = [...new Set(ordered.flatMap((row) => (row.authorityId ? [row.authorityId] : [])))]
  const authorities = new Map((authorityIds.length === 0 ? [] : await db.commsCrmAuthority.findMany({
    where: { id: { in: authorityIds }, organizationId: scope.organizationId },
    select: { externalTeamId: true, id: true, provider: true, teamId: true },
  })).map((row) => [row.id, row]))
  const hasMore = page.length > query.limit
  const last = ordered.at(-1)
  return {
    meta: { hasMore, nextCursor: hasMore && last ? encodeCursor(last) : null, prevCursor: null, total: total?.total ?? 0 },
    rows: ordered.map((row) => signupView(row, nameTags, row.authorityId ? authorities.get(row.authorityId) : undefined)),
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
    const row = await tx.newsletterSignup.findFirst({ where: signupWhere(scope, form.id, signupId), select: { id: true } })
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
  return signupView(updated, nameTagsOf(form, nameKeys), undefined)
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

/** A confirmed person the settle holds while it writes their record. */
export type NewsletterSettleSignup = SignupRow & { form: { fields: Prisma.JsonValue; id: string; listId: string | null } }

/**
 * The oldest confirmed signup of the team (or of one form) that no other
 * settle holds, locked for this transaction; null when none is waiting.
 */
export const holdConfirmedNewsletterSignup = async (
  tx: Prisma.TransactionClient,
  scope: NewsletterTeamScope,
  formId: string | null,
): Promise<NewsletterSettleSignup | null> => {
  const [next] = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT s.id FROM newsletter_signups s
     WHERE s.organization_id = ${scope.organizationId}::uuid AND s.team_id = ${scope.teamId}::uuid
       AND s.state = 'confirmed'
       ${formId ? Prisma.sql`AND s.form_id = ${formId}::uuid` : Prisma.empty}
     ORDER BY s.created_at ASC, s.id ASC
     LIMIT 1
     FOR UPDATE OF s SKIP LOCKED
  `)
  if (!next) return null
  return tx.newsletterSignup.findUniqueOrThrow({
    where: { id: next.id },
    include: { form: { select: { fields: true, id: true, listId: true } } },
  })
}

/** The record is written and on the list: from here the record is the person, and what they typed goes. */
export const markNewsletterSignupAdded = (
  tx: Prisma.TransactionClient,
  signupId: string,
  input: { authorityId: string; providerRecordId: string; userId: string },
  now: Date = new Date(),
): Promise<unknown> => tx.newsletterSignup.update({
  where: { id: signupId },
  data: {
    addedAt: now,
    addedByUserId: input.userId,
    authorityId: input.authorityId,
    blockedCode: null,
    providerRecordId: input.providerRecordId,
    state: 'added',
    values: Prisma.DbNull,
  },
})

/** The CRM would not take them, or the form's list is gone: listed with why, and not tried again. */
export const markNewsletterSignupBlocked = (
  tx: Prisma.TransactionClient,
  signupId: string,
  code: NewsletterSignupBlock,
): Promise<unknown> => tx.newsletterSignup.update({ where: { id: signupId }, data: { blockedCode: code, state: 'blocked' } })

/** Confirmed people still waiting for a person of the team, in the team or in one form. */
export const countConfirmedNewsletterSignups = (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  formId: string | null,
): Promise<number> => db.newsletterSignup.count({
  where: {
    organizationId: scope.organizationId,
    state: 'confirmed',
    teamId: scope.teamId,
    ...(formId ? { formId } : {}),
  },
})
