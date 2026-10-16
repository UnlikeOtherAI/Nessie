import { Prisma, type PrismaClient } from '@prisma/client'
import {
  COMMS_CONTACT_LIST_LIMITS,
  emptyNewsletterSignupCounts,
  NEWSLETTER_SIGNUP_LIMITS,
  NEWSLETTER_SIGNUP_WORDS,
  NewsletterSignupFormStyleSchema,
  UiLanguageSchema,
  type CommsCustomerImportProperty,
  type NewsletterSignupCounts,
  type NewsletterSignupField,
  type NewsletterSignupForm,
  type NewsletterSignupFormBlock,
  type NewsletterSignupFormCreate,
  type NewsletterSignupFormUpdate,
  type NewsletterSignupInstallation,
  type UiLanguage,
} from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import { newsletterLastFrom, requireNewsletterList } from './newsletter-campaigns.js'
import { NewsletterError, type NewsletterScope, type NewsletterTeamScope } from './newsletter-errors.js'
import { requireNewsletterSender } from './newsletter-senders.js'
import { readNewsletterChallengeSettings } from './newsletter-settings.js'
import { checkNewsletterSignupFields, newsletterSignupStarterFields } from './newsletter-signup-fields.js'

/**
 * A team's signup forms (docs/standards/newsletter.md → "Signup forms"). Every
 * member of the team reads and writes every form of it, as with campaigns; a
 * form of another team answers exactly as a missing one.
 */

export const newsletterSignupFormInclude = {
  sender: { select: { address: true, id: true, label: true, status: true, teamId: true } },
} satisfies Prisma.NewsletterSignupFormInclude

export type NewsletterSignupFormRow = Prisma.NewsletterSignupFormGetPayload<{
  include: typeof newsletterSignupFormInclude
}>

const json = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue

/** How many places a form remembers it was live on. */
const INSTALLED_ORIGINS = 20
/** A busy page is written down once an hour, not once a request. */
const SEEN_EVERY_MS = 60 * 60_000

/**
 * The snippet ran on `origin`: the form is live there. Origins are kept in the
 * order first seen and the channel is named after the first, because outside
 * a browser an `Origin` can be forged: a later caller adds to the list, never
 * renames it, and once twenty are held a new one is dropped. An origin already
 * known is written down at most once an hour. One conditional statement, so
 * two replicas seeing the same page agree.
 */
export const recordNewsletterSignupFormSeen = async (
  db: NewsletterDb,
  formId: string,
  origin: string,
  now: Date = new Date(),
): Promise<boolean> => {
  const at = Prisma.sql`(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')`
  const since = Prisma.sql`(${new Date(now.getTime() - SEEN_EVERY_MS).toISOString()}::timestamptz AT TIME ZONE 'UTC')`
  const written = await db.$executeRaw(Prisma.sql`
    UPDATE newsletter_signup_forms
       SET installed_first_seen_at = COALESCE(installed_first_seen_at, ${at}),
           installed_last_seen_at = ${at},
           installed_origins = CASE WHEN ${origin} = ANY(installed_origins) THEN installed_origins
                                    ELSE installed_origins || ARRAY[${origin}]::text[] END
     WHERE id = ${formId}::uuid
       AND CASE WHEN ${origin} = ANY(installed_origins)
                THEN installed_last_seen_at IS NULL OR installed_last_seen_at <= ${since}
                ELSE cardinality(installed_origins) < ${INSTALLED_ORIGINS} END
  `)
  return written === 1
}

/**
 * The name of a form's own new list: the form's, or with " (2)", " (3)"… when
 * the team has a list of that name already, letter case aside, as list names
 * are unique.
 */
const ownListName = async (db: NewsletterDb, scope: NewsletterTeamScope, name: string): Promise<string> => {
  const taken = new Set((await db.commsContactList.findMany({
    where: { organizationId: scope.organizationId, teamId: scope.teamId, name: { startsWith: name.slice(0, 40), mode: 'insensitive' } },
    select: { name: true },
  })).map((row) => row.name.toLowerCase()))
  for (let turn = 1; ; turn += 1) {
    const suffix = turn === 1 ? '' : ` (${turn})`
    const candidate = `${name.slice(0, COMMS_CONTACT_LIST_LIMITS.nameCharacters - suffix.length)}${suffix}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

export const newsletterSignupFormNotFound = (): NewsletterError =>
  new NewsletterError('NEWSLETTER_FORM_NOT_FOUND', 'Signup form not found')

/** The form's language; only these functions write it, so anything else is the column's default. */
export const newsletterSignupFormLanguage = (row: Pick<NewsletterSignupFormRow, 'language'>): UiLanguage => {
  const parsed = UiLanguageSchema.safeParse(row.language)
  return parsed.success ? parsed.data : 'en-GB'
}

/** The fields as stored: written only after `NewsletterSignupFieldsSchema` and the CRM's properties passed them. */
export const newsletterSignupFormFields = (row: Pick<NewsletterSignupFormRow, 'fields'>): NewsletterSignupField[] =>
  row.fields as unknown as NewsletterSignupField[]

/**
 * The mailbox the confirmation email goes through, while it is still this
 * team's and switched on. One that needs reconnecting still counts: the email
 * waits for it, as a newsletter does, rather than the form turning people away.
 */
const confirmationSender = (row: NewsletterSignupFormRow): NewsletterSignupFormRow['sender'] =>
  row.sender && row.sender.teamId === row.teamId && row.sender.status !== 'disabled' ? row.sender : null

/** Where the snippet has run, or null until a real page has loaded it. */
const installationOf = (row: NewsletterSignupFormRow): NewsletterSignupInstallation | null =>
  row.installedFirstSeenAt && row.installedLastSeenAt && row.installedOrigins.length > 0
    ? {
      firstSeenAt: row.installedFirstSeenAt.toISOString(),
      lastSeenAt: row.installedLastSeenAt.toISOString(),
      origins: row.installedOrigins.slice(0, INSTALLED_ORIGINS),
    }
    : null

/** Why the form takes no signups now, or null while it does: the public routes refuse while this is set. */
export const newsletterSignupFormBlock = (row: NewsletterSignupFormRow): NewsletterSignupFormBlock | null =>
  !row.listId ? 'noList' : !confirmationSender(row) ? 'noSender' : null

export const newsletterSignupFormView = (
  row: NewsletterSignupFormRow,
  counts: NewsletterSignupCounts = emptyNewsletterSignupCounts(),
): NewsletterSignupForm => {
  const sender = confirmationSender(row)
  const style = NewsletterSignupFormStyleSchema.safeParse(row.style)
  return {
    blocked: newsletterSignupFormBlock(row),
    buttonLabel: row.buttonLabel,
    challenge: row.challenge,
    channel: row.channel,
    counts,
    createdAt: row.createdAt.toISOString(),
    description: row.description,
    fields: newsletterSignupFormFields(row),
    id: row.id,
    installation: installationOf(row),
    language: newsletterSignupFormLanguage(row),
    listId: row.listId,
    name: row.name,
    redirectUrl: row.redirectUrl,
    sender: sender ? { address: sender.address, connectionId: sender.id, label: sender.label } : null,
    style: style.success ? style.data : 'classic',
    successMessage: row.successMessage,
    title: row.title,
    updatedAt: row.updatedAt.toISOString(),
  }
}

const COUNTED = ['pending', 'confirmed', 'added', 'blocked'] as const

/** What has become of each form's people; an expired signup is nobody's to count. */
const signupCounts = async (db: NewsletterDb, formIds: string[]): Promise<Map<string, NewsletterSignupCounts>> => {
  const counts = new Map(formIds.map((id) => [id, emptyNewsletterSignupCounts()]))
  if (formIds.length === 0) return counts
  const rows = await db.newsletterSignup.groupBy({
    by: ['formId', 'state'],
    where: { formId: { in: formIds }, state: { in: [...COUNTED] } },
    _count: { _all: true },
  })
  for (const row of rows) {
    const form = counts.get(row.formId)
    const state = COUNTED.find((entry) => entry === row.state)
    if (form && state) form[state] = row._count._all
  }
  return counts
}

const formWhere = (scope: NewsletterTeamScope, id: string): Prisma.NewsletterSignupFormWhereInput =>
  ({ id, organizationId: scope.organizationId, teamId: scope.teamId })

/** The form inside the caller's team, or `NEWSLETTER_FORM_NOT_FOUND`. */
export const loadNewsletterSignupForm = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  id: string,
): Promise<NewsletterSignupFormRow> => {
  const row = await db.newsletterSignupForm.findFirst({
    where: formWhere(scope, id), include: newsletterSignupFormInclude,
  })
  if (!row) throw newsletterSignupFormNotFound()
  return row
}

export const listNewsletterSignupForms = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
): Promise<NewsletterSignupForm[]> => {
  const rows = await db.newsletterSignupForm.findMany({
    where: { organizationId: scope.organizationId, teamId: scope.teamId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: newsletterSignupFormInclude,
    take: NEWSLETTER_SIGNUP_LIMITS.formsPerTeam,
  })
  const counts = await signupCounts(db, rows.map((row) => row.id))
  return rows.map((row) => newsletterSignupFormView(row, counts.get(row.id)))
}

export const readNewsletterSignupForm = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  id: string,
): Promise<NewsletterSignupForm> => {
  const row = await loadNewsletterSignupForm(db, scope, id)
  return newsletterSignupFormView(row, (await signupCounts(db, [row.id])).get(row.id))
}

/**
 * A new form for a list, in a language: its title, button and email field are
 * that language's fixed words until the team writes its own, and its mailbox
 * is whoever the team's last campaign was from, when this person may send
 * from it. `emailPropertyKey` is the CRM's email identity, read as the person.
 * With no list named, the form gets a list of its own, made in the same
 * transaction and named after it, so the form is that list's one source.
 */
export const createNewsletterSignupForm = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  input: NewsletterSignupFormCreate,
  emailPropertyKey: string,
): Promise<NewsletterSignupForm> => {
  const words = NEWSLETTER_SIGNUP_WORDS[input.language]
  const created = await prisma.$transaction(async (tx) => {
    // One create at a time for a team, so two at the cap cannot both pass the count.
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`newsletter-signup-forms:${scope.teamId}`}))`)
    if (input.listId) await requireNewsletterList(tx, scope, input.listId)
    const kept = await tx.newsletterSignupForm.count({
      where: { organizationId: scope.organizationId, teamId: scope.teamId },
    })
    if (kept >= NEWSLETTER_SIGNUP_LIMITS.formsPerTeam) {
      throw new NewsletterError('NEWSLETTER_FORM_LIMIT', 'This team has as many signup forms as it can keep')
    }
    const listId = input.listId ?? (await tx.commsContactList.create({
      data: {
        createdByUserId: scope.userId,
        name: await ownListName(tx, scope, input.name),
        organizationId: scope.organizationId,
        teamId: scope.teamId,
      },
      select: { id: true },
    })).id
    const from = await newsletterLastFrom(tx, scope)
    return tx.newsletterSignupForm.create({
      data: {
        buttonLabel: words.button,
        createdByUserId: scope.userId,
        fields: json(newsletterSignupStarterFields(input.language, emailPropertyKey)),
        language: input.language,
        listId,
        name: input.name,
        organizationId: scope.organizationId,
        senderConnectionId: from.senderConnectionId ?? null,
        teamId: scope.teamId,
        title: words.title,
      },
      include: newsletterSignupFormInclude,
    })
  })
  return newsletterSignupFormView(created)
}

/**
 * Changes a form's own settings. New fields are held to the CRM's properties
 * as the person saving reads them (`properties`, required when `fields` is in
 * the patch); a mailbox must be one they may send from; a list must be the
 * team's.
 */
export const updateNewsletterSignupForm = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
  patch: NewsletterSignupFormUpdate,
  properties: readonly CommsCustomerImportProperty[] | null,
): Promise<NewsletterSignupForm> => {
  const updated = await prisma.$transaction(async (tx) => {
    const form = await loadNewsletterSignupForm(tx, scope, id)
    if (patch.fields) {
      if (!properties) throw new Error('A form’s fields are checked against the CRM’s properties.')
      checkNewsletterSignupFields(patch.fields, properties)
    }
    if (patch.senderConnectionId && patch.senderConnectionId !== form.senderConnectionId) {
      await requireNewsletterSender(tx, scope, patch.senderConnectionId)
    }
    if (patch.listId && patch.listId !== form.listId) await requireNewsletterList(tx, scope, patch.listId)
    // A form asks for the team's own managed challenge only once the team has given its keys.
    if (patch.challenge && !(await readNewsletterChallengeSettings(tx, scope))?.secretRef) {
      throw new NewsletterError('NEWSLETTER_CHALLENGE_NOT_CONFIGURED',
        'Enter the challenge provider’s keys in the newsletter settings first')
    }
    return tx.newsletterSignupForm.update({
      where: { id: form.id },
      data: {
        ...(patch.buttonLabel !== undefined ? { buttonLabel: patch.buttonLabel } : {}),
        ...(patch.challenge !== undefined ? { challenge: patch.challenge } : {}),
        ...(patch.channel !== undefined ? { channel: patch.channel } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.fields !== undefined ? { fields: json(patch.fields) } : {}),
        ...(patch.language !== undefined ? { language: patch.language } : {}),
        ...(patch.listId !== undefined ? { listId: patch.listId } : {}),
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.redirectUrl !== undefined ? { redirectUrl: patch.redirectUrl } : {}),
        ...(patch.senderConnectionId !== undefined ? { senderConnectionId: patch.senderConnectionId } : {}),
        ...(patch.style !== undefined ? { style: patch.style } : {}),
        ...(patch.successMessage !== undefined ? { successMessage: patch.successMessage } : {}),
        ...(patch.title !== undefined ? { title: patch.title } : {}),
      },
      include: newsletterSignupFormInclude,
    })
  })
  return newsletterSignupFormView(updated, (await signupCounts(prisma, [updated.id])).get(updated.id))
}

/**
 * The form goes, with the people it staged; the CRM records and list members
 * already written stay where they are. A snippet still pasted somewhere then
 * reads as a form that is not there.
 */
export const deleteNewsletterSignupForm = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
): Promise<void> => {
  const deleted = await prisma.newsletterSignupForm.deleteMany({ where: formWhere(scope, id) })
  if (deleted.count === 0) throw newsletterSignupFormNotFound()
}
