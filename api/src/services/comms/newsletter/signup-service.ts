import type { CommsCrmAuthority, PrismaClient } from '@prisma/client'
import type {
  AuditAction,
  AuthorizedActionContext,
  NewsletterSignup,
  NewsletterSignupForm,
  NewsletterSignupFormCreate,
  NewsletterSignupFormUpdate,
  NewsletterSignupPage,
  NewsletterSignupProperty,
  NewsletterSignupQuery,
} from '@nessie/schemas'
import {
  createNewsletterSignupForm,
  deleteNewsletterSignup,
  deleteNewsletterSignupForm,
  listNewsletterSignups,
  newsletterSignupEmailProperty,
  newsletterSignupProperties,
  resendNewsletterSignupConfirmation,
  updateNewsletterSignupForm,
  type NewsletterScope,
} from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import type { ContactServiceDeps } from '../contacts/deps.js'
import { contactCrmProvider, contactViewer } from '../contacts/record-reader.js'
import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import { CustomerImportError } from '../customer-import/errors.js'
import { importAuthorityNameKeys, type CustomerImportProvider } from '../customer-import/provider.js'
import { requireCustomerImportAuthority } from '../customer-import/store.js'
import type { CustomerProvider } from '../customer-provider.js'

/**
 * Signup forms as a person of the team works on them
 * (docs/standards/newsletter.md → "Signup forms"): each change is the
 * `@nessie/team-admin` function of the same job, with the CRM read as the
 * person where the job needs it and the audit entry their change leaves.
 */

/**
 * The team's CRM as this person may write people into it: the import's own
 * gate (`requireCustomerImportAuthority`) and the import's own provider, read
 * as them. A form's fields, its email property and the settle all start here.
 */
export const signupCrmFor = async (
  contacts: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
): Promise<{ authority: CommsCrmAuthority; crm: CustomerImportProvider; provider: CustomerProvider }> => {
  const authority = await requireCustomerImportAuthority(contacts.prisma, actor, scope.teamId)
  const provider = await contactCrmProvider(contacts, authority, contactViewer(actor))
  if (!provider.import) {
    throw new CustomerImportError(503, 'IMPORT_PROVIDER_UNAVAILABLE', 'This CRM cannot add people from Nessie.')
  }
  return { authority, crm: provider.import, provider }
}

const crmProperties = async (contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope) =>
  (await (await signupCrmFor(contacts, actor, scope)).crm.properties()).properties

const record = (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
  action: AuditAction,
  resource: { id: string; type: 'newsletter_signup' | 'newsletter_signup_form' },
  metadata: Record<string, unknown> = {},
): Promise<void> => emitAuditEvent(prisma, {
  action,
  actorContext: actor,
  metadata: { teamId: scope.teamId, ...metadata },
  outcome: 'success',
  resourceId: resource.id,
  resourceType: resource.type,
})

const formOf = (id: string) => ({ id, type: 'newsletter_signup_form' as const })

/** The CRM's properties a form may ask for, as this person reads the CRM. */
export const listSignupProperties = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope,
): Promise<NewsletterSignupProperty[]> => newsletterSignupProperties(await crmProperties(contacts, actor, scope))

export const createSignupForm = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope, input: NewsletterSignupFormCreate,
): Promise<NewsletterSignupForm> => {
  const emailPropertyKey = newsletterSignupEmailProperty(await crmProperties(contacts, actor, scope))
  const form = await createNewsletterSignupForm(contacts.prisma, scope, input, emailPropertyKey)
  await record(contacts.prisma, actor, scope, 'comms.newsletter.form_created', formOf(form.id), {
    language: form.language, listId: form.listId,
  })
  return form
}

export const updateSignupForm = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope, id: string,
  patch: NewsletterSignupFormUpdate,
): Promise<NewsletterSignupForm> => {
  const properties = patch.fields ? await crmProperties(contacts, actor, scope) : null
  const form = await updateNewsletterSignupForm(contacts.prisma, scope, id, patch, properties)
  // Which settings, never what they say: a title or a label is the team's own words.
  await record(contacts.prisma, actor, scope, 'comms.newsletter.form_updated', formOf(id), {
    fields: Object.keys(patch).sort(),
  })
  return form
}

export const deleteSignupForm = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, id: string,
): Promise<void> => {
  await deleteNewsletterSignupForm(prisma, scope, id)
  await record(prisma, actor, scope, 'comms.newsletter.form_deleted', formOf(id))
}

/** Which CRM properties hold a person's name, from the team's CRM choice, so a page needs no CRM read. */
const nameKeysFor = async (prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope) => {
  const authority = (await listVisibleCustomerAuthorities(prisma, actor)).find((row) => row.teamId === scope.teamId)
  return authority ? importAuthorityNameKeys(authority) : []
}

export const listSignups = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, formId: string,
  query: NewsletterSignupQuery,
): Promise<NewsletterSignupPage> =>
  listNewsletterSignups(prisma, scope, formId, query, await nameKeysFor(prisma, actor, scope))

export const resendSignup = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, formId: string, signupId: string,
): Promise<NewsletterSignup> =>
  resendNewsletterSignupConfirmation(prisma, scope, formId, signupId, await nameKeysFor(prisma, actor, scope))

export const deleteSignup = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, formId: string, signupId: string,
): Promise<void> => {
  await deleteNewsletterSignup(prisma, scope, formId, signupId)
  await record(prisma, actor, scope, 'comms.newsletter.signup_deleted', { id: signupId, type: 'newsletter_signup' }, {
    formId,
  })
}
