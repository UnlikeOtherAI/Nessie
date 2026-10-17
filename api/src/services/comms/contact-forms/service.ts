import type { PrismaClient } from '@prisma/client'
import type {
  AuditAction,
  AuthorizedActionContext,
  ContactForm,
  ContactFormCreate,
  ContactFormSubmission,
  ContactFormSubmissionPage,
  ContactFormSubmissionQuery,
  ContactFormUpdate,
} from '@nessie/schemas'
import {
  createContactForm,
  deleteContactForm,
  deleteContactFormSubmission,
  listContactFormSubmissions,
  markContactFormSubmissionRead,
  readContactFormSubmission,
  updateContactForm,
  type NewsletterScope,
} from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import type { ContactServiceDeps } from '../contacts/deps.js'
import { publicFormCrmProperties, publicFormNameKeys } from '../public-forms/crm.js'
import { auditPublicFormOwnList, requirePublicFormListRoom } from '../public-forms/own-list.js'

/**
 * Contact forms as a person of the team works on them
 * (docs/standards/contact-forms.md): each change is the `@nessie/team-admin`
 * function of the same job, with the CRM read as the person where the job
 * needs it and the audit entry their change leaves, as signup forms' are.
 */

const record = (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
  action: AuditAction,
  resource: { id: string; type: 'contact_form' | 'contact_form_submission' },
  metadata: Record<string, unknown> = {},
): Promise<void> => emitAuditEvent(prisma, {
  action,
  actorContext: actor,
  metadata: { teamId: scope.teamId, ...metadata },
  outcome: 'success',
  resourceId: resource.id,
  resourceType: resource.type,
})

const formOf = (id: string) => ({ id, type: 'contact_form' as const })

/** A new form, its fields named by the CRM's properties as this person reads them, with its own list unless named. */
export const createForm = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope, input: ContactFormCreate,
): Promise<ContactForm> => {
  const properties = await publicFormCrmProperties(contacts, actor, scope)
  if (!input.listId) await requirePublicFormListRoom(contacts.prisma, scope)
  const form = await createContactForm(contacts.prisma, scope, input, properties)
  if (!input.listId && form.listId) await auditPublicFormOwnList(contacts.prisma, actor, scope, form.id, form.listId)
  await record(contacts.prisma, actor, scope, 'comms.contact_form.created', formOf(form.id), {
    language: form.language, listId: form.listId, ownList: !input.listId,
  })
  return form
}

export const updateForm = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope, id: string,
  patch: ContactFormUpdate,
): Promise<ContactForm> => {
  const properties = patch.fields ? await publicFormCrmProperties(contacts, actor, scope) : null
  const form = await updateContactForm(contacts.prisma, scope, id, patch, properties)
  // Which settings, never what they say: a title or a label is the team's own words.
  await record(contacts.prisma, actor, scope, 'comms.contact_form.updated', formOf(id), {
    fields: Object.keys(patch).sort(),
  })
  return form
}

export const deleteForm = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, id: string,
): Promise<void> => {
  await deleteContactForm(prisma, scope, id)
  await record(prisma, actor, scope, 'comms.contact_form.deleted', formOf(id))
}

export const listSubmissions = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, formId: string,
  query: ContactFormSubmissionQuery,
): Promise<ContactFormSubmissionPage> =>
  listContactFormSubmissions(prisma, scope, formId, query, await publicFormNameKeys(prisma, actor, scope))

export const readSubmission = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, formId: string, submissionId: string,
): Promise<ContactFormSubmission> =>
  readContactFormSubmission(prisma, scope, formId, submissionId, await publicFormNameKeys(prisma, actor, scope))

export const markSubmissionRead = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, formId: string, submissionId: string,
): Promise<ContactFormSubmission> =>
  markContactFormSubmissionRead(prisma, scope, formId, submissionId, await publicFormNameKeys(prisma, actor, scope))

export const deleteSubmission = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, formId: string, submissionId: string,
): Promise<void> => {
  await deleteContactFormSubmission(prisma, scope, formId, submissionId)
  await record(prisma, actor, scope, 'comms.contact_form.submission_deleted', {
    id: submissionId, type: 'contact_form_submission',
  }, { formId })
}
