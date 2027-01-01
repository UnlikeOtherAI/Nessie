import { Prisma } from '@prisma/client'
import { PublicFormLocationSchema, type NewsletterRecordRef, type PublicFormLocation } from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterTeamScope } from './newsletter-errors.js'

/**
 * What a page of a public form's rows shares, whichever form kind kept them
 * (docs/standards/newsletter-signup-forms.md → "Routes",
 * docs/standards/contact-forms.md): the cursor that pages them newest first,
 * the name a person typed, the search over the address and that name, where a
 * row came from, and the CRM record it names.
 */

/** A page boundary: when the row was made, then its id, so it stays put while rows change state. */
export const encodePublicFormCursor = (row: { createdAt: Date; id: string }): string =>
  Buffer.from(JSON.stringify({ c: row.createdAt.toISOString(), i: row.id }), 'utf8').toString('base64url')

export const decodePublicFormCursor = (cursor: string, message: string): { createdAt: Date; id: string } => {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    const { c, i } = (value ?? {}) as { c?: unknown; i?: unknown }
    const createdAt = typeof c === 'string' ? new Date(c) : null
    if (createdAt && Number.isFinite(createdAt.getTime()) && typeof i === 'string' && /^[0-9a-f-]{36}$/.test(i)) {
      return { createdAt, id: i }
    }
  } catch { /* answered below */ }
  throw new NewsletterError('VALIDATION_ERROR', message)
}

/** The SQL that keeps a page after its cursor, newest first, on the row alias `s`. */
export const publicFormAfterCursor = (after: { createdAt: Date; id: string } | null): Prisma.Sql =>
  after
    ? Prisma.sql`AND (s.created_at, s.id) < ((${after.createdAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'), ${after.id}::uuid)`
    : Prisma.empty

/** The location a row keeps, or null when its form did not record one. */
export const publicFormLocation = (row: { location: Prisma.JsonValue }): PublicFormLocation | null => {
  const parsed = PublicFormLocationSchema.safeParse(row.location)
  return parsed.success ? parsed.data : null
}

/** A location as the row's column takes it. */
export const publicFormLocationColumn = (location: PublicFormLocation | null) => location ?? Prisma.DbNull

/**
 * The CRM properties a person's name is kept in, from the team's CRM choice
 * alone, where no property reading is at hand: DeepCRM's display-name
 * attribute, and HubSpot's first name with the family name after it.
 */
export const publicFormAuthorityNameKeys = (
  authority: { displayNameAttribute: string | null; provider: string },
): string[] => authority.provider === 'hubspot' ? ['firstname', 'lastname']
  : authority.displayNameAttribute ? [authority.displayNameAttribute] : []

/** The fields whose values are written to the CRM's name properties (`nameKeys`), in the form's order. */
export const publicFormNameTags = (
  fields: ReadonlyArray<{ kind: string; propertyKey: string | null; tag: string }>,
  nameKeys: readonly string[],
): string[] => fields
  .filter((field) => field.kind === 'text' && field.propertyKey !== null && nameKeys.includes(field.propertyKey))
  .map((field) => field.tag)

/** What they typed into the name fields, joined in field order. */
export const publicFormTypedName = (
  values: Readonly<Record<string, unknown>> | null,
  nameTags: readonly string[],
): string =>
  values
    ? nameTags.map((tag) => {
      const value = values[tag]
      return typeof value === 'string' ? value.trim() : ''
    }).filter(Boolean).join(' ')
    : ''

/**
 * `q` over the row's address and what was typed into the name fields, on the
 * row alias `s`. What a person typed is text: `%`, `_` and `\` are LIKE's own,
 * and are matched as themselves.
 */
export const publicFormSearch = (q: string | undefined, nameTags: readonly string[]): Prisma.Sql | null => {
  const search = q?.trim() ? `%${q.trim().replace(/[\\%_]/g, '\\$&')}%` : null
  return search ? Prisma.sql`(s.email ILIKE ${search} OR EXISTS (
      SELECT 1 FROM jsonb_each_text(CASE WHEN jsonb_typeof(s.values) = 'object' THEN s.values ELSE '{}'::jsonb END) typed
       WHERE typed.key IN (${nameTags.length > 0 ? Prisma.join(nameTags) : Prisma.sql`NULL`})
         AND typed.value ILIKE ${search}))` : null
}

type AuthorityRef = { externalTeamId: string | null; id: string; provider: 'deepcrm' | 'hubspot'; teamId: string }

/** The CRM authorities the rows name, read once for a page. */
export const publicFormAuthorities = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  rows: ReadonlyArray<{ authorityId: string | null }>,
): Promise<Map<string, AuthorityRef>> => {
  const ids = [...new Set(rows.flatMap((row) => (row.authorityId ? [row.authorityId] : [])))]
  return new Map((ids.length === 0 ? [] : await db.commsCrmAuthority.findMany({
    where: { id: { in: ids }, organizationId: scope.organizationId },
    select: { externalTeamId: true, id: true, provider: true, teamId: true },
  })).map((row) => [row.id, row]))
}

/** The address the Contacts pages use for a record (`contactRecordKey`), or null when the row names none. */
export const publicFormRecordRef = (
  row: { authorityId: string | null; providerRecordId: string | null },
  authorities: ReadonlyMap<string, AuthorityRef>,
): NewsletterRecordRef | null => {
  const authority = row.authorityId ? authorities.get(row.authorityId) : undefined
  return authority && row.providerRecordId
    ? {
      provider: authority.provider,
      recordId: row.providerRecordId,
      teamKey: authority.externalTeamId ?? authority.teamId,
    }
    : null
}
