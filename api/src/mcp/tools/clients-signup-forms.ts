import {
  NewsletterSignupFormCreateSchema,
  NewsletterSignupFormUpdateSchema,
  NewsletterSignupQuerySchema,
  newsletterSignupPageUrl,
  renderNewsletterSignupEmbedCode,
} from '@nessie/schemas'
import {
  listNewsletterSignupForms,
  loadNewsletterSignupPublicForm,
  newsletterSignupFormPublicView,
  readNewsletterSignupForm,
  newsletterSignupFormNotFound,
} from '@nessie/team-admin'
import { z } from 'zod'

import {
  createSignupForm,
  deleteSignup,
  deleteSignupForm,
  listSignupProperties,
  listSignups,
  resendSignup,
  updateSignupForm,
} from '../../services/comms/newsletter/signup-service.js'
import { CLIENTS_UNAVAILABLE } from '../clients-runtime.js'
import type { McpToolDefinition } from '../tool-context.js'
import {
  publicFormOrigins, updatePublicForm, withPublicFormScope, withPublicFormSettings,
} from './clients-public-form-access.js'

const FormId = z.string().uuid().describe('A form id from nessie_newsletter_signup_form_list.')
const SignupId = z.string().uuid().describe('A signup id from nessie_newsletter_signup_list.')

export const clientsSignupFormTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_signup_form_list',
    title: 'List newsletter signup forms',
    description: 'List the selected team’s newsletter signup forms.',
    effect: 'read',
    inputSchema: {},
    run: (context) => withPublicFormScope(context, 'clients_read', async (scope) => ({
      forms: await listNewsletterSignupForms(context.prisma, scope),
    })),
  },
  {
    name: 'nessie_newsletter_signup_form_get',
    title: 'Read a newsletter signup form',
    description: 'Read a signup form’s settings, HTML embed code and hosted address. Find the form with nessie_newsletter_signup_form_list.',
    effect: 'read',
    inputSchema: { formId: FormId },
    run: (context, { formId }) => withPublicFormScope(context, 'clients_read', async (scope) => {
      const form = await readNewsletterSignupForm(context.prisma, scope, formId as string)
      const publicForm = await loadNewsletterSignupPublicForm(context.prisma, form.id)
      if (!publicForm) throw newsletterSignupFormNotFound()
      const origins = publicFormOrigins(context)
      return {
        ...form,
        embedCode: renderNewsletterSignupEmbedCode(newsletterSignupFormPublicView(publicForm), origins),
        pageUrl: newsletterSignupPageUrl(origins, form.id),
      }
    }),
  },
  {
    name: 'nessie_newsletter_signup_form_properties',
    title: 'List signup field properties',
    description: 'List the CRM properties that signup fields can write, with their field types and choices.',
    effect: 'read',
    openWorld: true,
    inputSchema: {},
    run: (context) => withPublicFormScope(context, 'clients_read', async (scope) => context.clients
      ? { properties: await listSignupProperties(context.clients.contacts, context.actorContext, scope) }
      : CLIENTS_UNAVAILABLE),
  },
  {
    name: 'nessie_newsletter_signup_form_create',
    title: 'Create a newsletter signup form',
    description: 'Create a signup form with the default words and email field for its language. Set listId to null to create a list for it.',
    effect: 'write',
    openWorld: true,
    inputSchema: NewsletterSignupFormCreateSchema.shape,
    run: (context, input) => withPublicFormSettings(context, true, (contacts, actor, scope) =>
      createSignupForm(contacts, actor, scope, NewsletterSignupFormCreateSchema.parse(input))),
  },
  {
    name: 'nessie_newsletter_signup_form_update',
    title: 'Update a newsletter signup form',
    description: 'Change a signup form’s settings. Read the form first with nessie_newsletter_signup_form_get, and pass the complete ordered array if replacing fields.',
    effect: 'write',
    openWorld: true,
    inputSchema: { formId: FormId, changes: NewsletterSignupFormUpdateSchema },
    run: (context, { formId, changes }) => withPublicFormSettings(
      context,
      Boolean((changes as { senderConnectionId?: string } | undefined)?.senderConnectionId),
      (contacts, actor, scope) => updatePublicForm(context, () => updateSignupForm(
        contacts, actor, scope, formId as string, NewsletterSignupFormUpdateSchema.parse(changes),
      )),
    ),
  },
  {
    name: 'nessie_newsletter_signup_form_delete',
    title: 'Delete a newsletter signup form',
    description: 'Delete a signup form and its signup rows. Find the form with nessie_newsletter_signup_form_list.',
    effect: 'delete',
    inputSchema: { formId: FormId },
    run: (context, { formId }) => withPublicFormScope(context, 'clients_write', async (scope) => {
      await deleteSignupForm(context.prisma, context.actorContext, scope, formId as string)
      return { deleted: true }
    }),
  },
  {
    name: 'nessie_newsletter_signup_list',
    title: 'List newsletter signups',
    description: 'List a signup form’s entries with their confirmation status. Pass the returned next cursor to read another page.',
    effect: 'read',
    inputSchema: {
      ...NewsletterSignupQuerySchema.shape,
      formId: FormId,
      limit: z.number().int().min(1).max(100).optional(),
    },
    run: (context, { formId, ...query }) => withPublicFormScope(context, 'clients_read', (scope) =>
      listSignups(context.prisma, context.actorContext, scope, formId as string,
        NewsletterSignupQuerySchema.parse(query))),
  },
  {
    name: 'nessie_newsletter_signup_resend',
    title: 'Resend a signup confirmation',
    description: 'Queue another confirmation email for a pending signup. Find the signup with nessie_newsletter_signup_list.',
    effect: 'write',
    openWorld: true,
    inputSchema: { formId: FormId, signupId: SignupId },
    run: (context, { formId, signupId }) => withPublicFormScope(context, 'clients_send', (scope) =>
      resendSignup(context.prisma, context.actorContext, scope, formId as string, signupId as string)),
  },
  {
    name: 'nessie_newsletter_signup_delete',
    title: 'Remove a newsletter signup',
    description: 'Remove a signup row from a form. Find the signup with nessie_newsletter_signup_list.',
    effect: 'delete',
    inputSchema: { formId: FormId, signupId: SignupId },
    run: (context, { formId, signupId }) => withPublicFormScope(context, 'clients_write', async (scope) => {
      await deleteSignup(context.prisma, context.actorContext, scope, formId as string, signupId as string)
      return { deleted: true }
    }),
  },
]
