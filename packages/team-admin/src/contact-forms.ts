import { Prisma, type PrismaClient } from '@prisma/client'
import {
  CONTACT_FORM_LIMITS,
  CONTACT_FORM_WORDS,
  ContactFormFieldsSchema,
  NewsletterSignupFormStyleSchema,
  UiLanguageSchema,
  type CommsCustomerImportProperty,
  type ContactForm,
  type ContactFormBlock,
  type ContactFormCounts,
  type ContactFormCreate,
  type ContactFormField,
  type ContactFormUpdate,
  type UiLanguage,
} from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import { newsletterLastFrom } from './newsletter-campaigns.js'
import { NewsletterError, type NewsletterScope, type NewsletterTeamScope } from './newsletter-errors.js'
import { requireNewsletterSender } from './newsletter-senders.js'
import { readNewsletterChallengeSettings } from './newsletter-settings.js'
import { checkContactFormFields, contactFormStarterFields } from './contact-form-fields.js'
import { publicFormInstallation } from './public-form-installation.js'
import { createPublicFormOwnList } from './public-form-lists.js'

/**
 * A team's contact forms (docs/standards/contact-forms.md). Every member of
 * the team reads and writes every form of it, as with signup forms; a form of
 * another team answers exactly as a missing one. A form fills only a list
 * that requires consent: writing in is not agreeing to marketing.
 */

export const contactFormInclude = {
  notify: { select: { address: true, id: true, label: true, status: true, teamId: true } },
} satisfies Prisma.ContactFormInclude

export type ContactFormRow = Prisma.ContactFormGetPayload<{ include: typeof contactFormInclude }>

const json = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue

export const contactFormNotFound = (): NewsletterError =>
  new NewsletterError('CONTACT_FORM_NOT_FOUND', 'Contact form not found')

/** The form's language; only these functions write it, so anything else is the column's default. */
export const contactFormLanguage = (row: Pick<ContactFormRow, 'language'>): UiLanguage => {
  const parsed = UiLanguageSchema.safeParse(row.language)
  return parsed.success ? parsed.data : 'en-GB'
}

/** The fields as stored: written only after `ContactFormFieldsSchema` and the CRM's properties passed them. */
export const contactFormFields = (row: Pick<ContactFormRow, 'fields'>): ContactFormField[] => {
  const parsed = ContactFormFieldsSchema.safeParse(row.fields)
  if (!parsed.success) throw new Error('A contact form’s stored fields do not parse.')
  return parsed.data
}

/**
 * The mailbox told of each submission, while it is still this team's and
 * switched on. One that needs reconnecting still counts: the email waits for
 * it, as a signup's confirmation does.
 */
export const contactFormNotifyMailbox = (
  row: Pick<ContactFormRow, 'notify' | 'teamId'>,
): ContactFormRow['notify'] =>
  row.notify && row.notify.teamId === row.teamId && row.notify.status !== 'disabled' ? row.notify : null

/** Why the form takes no submissions now, or null while it does. With no mailbox it still takes them. */
export const contactFormBlock = (row: Pick<ContactFormRow, 'listId'>): ContactFormBlock | null =>
  !row.listId ? 'noList' : null

const emptyCounts = (): ContactFormCounts => ({ total: 0, unread: 0 })

export const contactFormView = (row: ContactFormRow, counts: ContactFormCounts = emptyCounts()): ContactForm => {
  const notify = contactFormNotifyMailbox(row)
  const style = NewsletterSignupFormStyleSchema.safeParse(row.style)
  return {
    blocked: contactFormBlock(row),
    buttonLabel: row.buttonLabel,
    challenge: row.challenge,
    channel: row.channel,
    counts,
    createdAt: row.createdAt.toISOString(),
    description: row.description,
    fields: contactFormFields(row),
    id: row.id,
    installation: publicFormInstallation(row),
    language: contactFormLanguage(row),
    listId: row.listId,
    name: row.name,
    notify: notify ? { address: notify.address, connectionId: notify.id, label: notify.label } : null,
    recordIpAddress: row.recordIpAddress,
    recordLocation: row.recordLocation,
    redirectUrl: row.redirectUrl,
    style: style.success ? style.data : 'classic',
    successMessage: row.successMessage,
    title: row.title,
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** How many submissions each form keeps, and how many nobody in the team has opened. */
export const contactFormCounts = async (
  db: NewsletterDb,
  formIds: string[],
): Promise<Map<string, ContactFormCounts>> => {
  const counts = new Map(formIds.map((id) => [id, emptyCounts()]))
  if (formIds.length === 0) return counts
  const rows = await db.$queryRaw<Array<{ formId: string; total: number; unread: number }>>(Prisma.sql`
    SELECT form_id AS "formId", count(*)::int AS total, count(*) FILTER (WHERE read_at IS NULL)::int AS unread
      FROM contact_form_submissions
     WHERE form_id IN (${Prisma.join(formIds.map((id) => Prisma.sql`${id}::uuid`))})
     GROUP BY form_id
  `)
  for (const row of rows) counts.set(row.formId, { total: row.total, unread: row.unread })
  return counts
}

const formWhere = (scope: NewsletterTeamScope, id: string): Prisma.ContactFormWhereInput =>
  ({ id, organizationId: scope.organizationId, teamId: scope.teamId })

/** The form inside the caller's team, or `CONTACT_FORM_NOT_FOUND`. */
export const loadContactForm = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  id: string,
): Promise<ContactFormRow> => {
  const row = await db.contactForm.findFirst({ where: formWhere(scope, id), include: contactFormInclude })
  if (!row) throw contactFormNotFound()
  return row
}

export const listContactForms = async (db: NewsletterDb, scope: NewsletterTeamScope): Promise<ContactForm[]> => {
  const rows = await db.contactForm.findMany({
    where: { organizationId: scope.organizationId, teamId: scope.teamId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: contactFormInclude,
    take: CONTACT_FORM_LIMITS.formsPerTeam,
  })
  const counts = await contactFormCounts(db, rows.map((row) => row.id))
  return rows.map((row) => contactFormView(row, counts.get(row.id)))
}

export const readContactForm = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  id: string,
): Promise<ContactForm> => {
  const row = await loadContactForm(db, scope, id)
  return contactFormView(row, (await contactFormCounts(db, [row.id])).get(row.id))
}

/**
 * The list, when it is one of this team's that requires consent: its own, or
 * another contact form's. A list the team made or imported sends to everyone
 * on it, which people who only wrote in never agreed to.
 */
const requireConsentedList = async (db: NewsletterDb, scope: NewsletterScope, listId: string): Promise<void> => {
  const list = await db.commsContactList.findFirst({
    where: { id: listId, organizationId: scope.organizationId, teamId: scope.teamId },
    select: { consentRequired: true },
  })
  if (!list) throw new NewsletterError('NEWSLETTER_LIST_NOT_FOUND', 'Contact list not found')
  if (!list.consentRequired) {
    throw new NewsletterError('CONTACT_FORM_LIST_NOT_CONSENTED',
      'A contact form fills only a list whose campaigns reach people who confirmed marketing')
  }
}

/**
 * A new form, in a language: its title, button and fields are that language's
 * fixed words until the team writes its own (`contactFormStarterFields`, held
 * to the CRM's properties as the person reads them), and its mailbox is
 * whoever the team's last campaign was from, when this person may send from
 * it. With no list named, the form gets a consent-required list of its own,
 * made in the same transaction and named after it.
 */
export const createContactForm = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  input: ContactFormCreate,
  properties: readonly CommsCustomerImportProperty[],
): Promise<ContactForm> => {
  const words = CONTACT_FORM_WORDS[input.language]
  const fields = contactFormStarterFields(input.language, properties)
  const created = await prisma.$transaction(async (tx) => {
    // One create at a time for a team, so two at the cap cannot both pass the count.
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`contact-forms:${scope.teamId}`}))`)
    if (input.listId) await requireConsentedList(tx, scope, input.listId)
    const kept = await tx.contactForm.count({ where: { organizationId: scope.organizationId, teamId: scope.teamId } })
    if (kept >= CONTACT_FORM_LIMITS.formsPerTeam) {
      throw new NewsletterError('CONTACT_FORM_LIMIT', 'This team has as many contact forms as it can keep')
    }
    const listId = input.listId ?? await createPublicFormOwnList(tx, scope, input.name, { consentRequired: true })
    const from = await newsletterLastFrom(tx, scope)
    return tx.contactForm.create({
      data: {
        buttonLabel: words.button,
        createdByUserId: scope.userId,
        fields: json(fields),
        language: input.language,
        listId,
        name: input.name,
        notifyConnectionId: from.senderConnectionId ?? null,
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        title: words.title,
      },
      include: contactFormInclude,
    })
  })
  return contactFormView(created)
}

/**
 * Changes a form's own settings. New fields are held to the CRM's properties
 * as the person saving reads them (`properties`, required when `fields` is in
 * the patch); a mailbox must be one they may send from; a list must be the
 * team's and require consent.
 */
export const updateContactForm = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
  patch: ContactFormUpdate,
  properties: readonly CommsCustomerImportProperty[] | null,
): Promise<ContactForm> => {
  const updated = await prisma.$transaction(async (tx) => {
    const form = await loadContactForm(tx, scope, id)
    if (patch.fields) {
      if (!properties) throw new Error('A form’s fields are checked against the CRM’s properties.')
      checkContactFormFields(patch.fields, properties)
    }
    if (patch.notifyConnectionId && patch.notifyConnectionId !== form.notifyConnectionId) {
      await requireNewsletterSender(tx, scope, patch.notifyConnectionId)
    }
    if (patch.listId && patch.listId !== form.listId) await requireConsentedList(tx, scope, patch.listId)
    // A form asks for the team's own managed challenge only once the team has given its keys.
    if (patch.challenge && !(await readNewsletterChallengeSettings(tx, scope))?.secretRef) {
      throw new NewsletterError('NEWSLETTER_CHALLENGE_NOT_CONFIGURED',
        'Enter the challenge provider’s keys in the newsletter settings first')
    }
    return tx.contactForm.update({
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
        ...(patch.notifyConnectionId !== undefined ? { notifyConnectionId: patch.notifyConnectionId } : {}),
        ...(patch.recordIpAddress !== undefined ? { recordIpAddress: patch.recordIpAddress } : {}),
        ...(patch.recordLocation !== undefined ? { recordLocation: patch.recordLocation } : {}),
        ...(patch.redirectUrl !== undefined ? { redirectUrl: patch.redirectUrl } : {}),
        ...(patch.style !== undefined ? { style: patch.style } : {}),
        ...(patch.successMessage !== undefined ? { successMessage: patch.successMessage } : {}),
        ...(patch.title !== undefined ? { title: patch.title } : {}),
      },
      include: contactFormInclude,
    })
  })
  return contactFormView(updated, (await contactFormCounts(prisma, [updated.id])).get(updated.id))
}

/**
 * The form goes, with every submission it kept; the CRM records and list
 * members already written stay where they are. A snippet still pasted
 * somewhere then reads as a form that is not there.
 */
export const deleteContactForm = async (prisma: PrismaClient, scope: NewsletterScope, id: string): Promise<void> => {
  const deleted = await prisma.contactForm.deleteMany({ where: formWhere(scope, id) })
  if (deleted.count === 0) throw contactFormNotFound()
}
