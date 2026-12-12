import {
  NewsletterSignupFormCreateSchema,
  NewsletterSignupFormUpdateSchema,
  NewsletterSignupQuerySchema,
  newsletterSignupPageUrl,
  renderNewsletterSignupAssistantBrief,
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

const FormId = z.string().uuid().describe('A form id from nessie_newsletter_signup_form_get.')
const SignupId = z.string().uuid().describe('A signup id from nessie_newsletter_signup_list.')

const Changes = NewsletterSignupFormUpdateSchema.innerType().extend({
  fields: NewsletterSignupFormUpdateSchema.innerType().shape.fields.describe('Every field, in order, replacing the form’s.'),
  channel: NewsletterSignupFormUpdateSchema.innerType().shape.channel
    .describe('List the form under Clients › Channels once it runs on a site.'),
  listId: NewsletterSignupFormUpdateSchema.innerType().shape.listId
    .describe('The contact list signups join, from nessie_clients_contactlists_list.'),
  senderConnectionId: NewsletterSignupFormUpdateSchema.innerType().shape.senderConnectionId
    .describe('The mailbox that sends the confirmation email, from nessie_newsletter_settings_get.'),
}).refine((patch) => Object.keys(patch).length > 0, 'Nothing to change.')

const FormWriteAction = z.enum(['create', 'update', 'delete'])
const SignupActAction = z.enum(['resend', 'delete'])

export const clientsSignupFormTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_signup_form_get',
    title: 'List or read newsletter signup forms and properties',
    description: 'Omit `formId` to list the team’s signup forms (set `includeProperties: true` to also list writable '
      + 'CRM signup field properties); pass `formId` to read one form’s settings, embed code, hosted URL and assistant brief.',
    effect: 'read',
    openWorld: true,
    inputSchema: {
      formId: FormId.optional(),
      includeProperties: z.boolean().optional().describe('Also return writable CRM properties for signup fields.'),
    },
    run: (context, input) => withPublicFormScope(context, 'clients_read', async (scope) => {
      if (input.formId !== undefined) {
        const form = await readNewsletterSignupForm(context.prisma, scope, FormId.parse(input.formId))
        const publicForm = await loadNewsletterSignupPublicForm(context.prisma, form.id)
        if (!publicForm) throw newsletterSignupFormNotFound()
        const origins = publicFormOrigins(context)
        const view = newsletterSignupFormPublicView(publicForm)
        const properties = input.includeProperties === true
          ? (context.clients ? await listSignupProperties(context.clients.contacts, scope.actorContext, scope) : undefined)
          : undefined
        return {
          ...form,
          assistantBrief: renderNewsletterSignupAssistantBrief(view, origins),
          embedCode: renderNewsletterSignupEmbedCode(view, origins),
          pageUrl: newsletterSignupPageUrl(origins, form.id),
          ...(properties !== undefined ? { properties } : {}),
        }
      }
      if (input.includeProperties === true) {
        if (!context.clients) return CLIENTS_UNAVAILABLE
        const [forms, properties] = await Promise.all([
          listNewsletterSignupForms(context.prisma, scope),
          listSignupProperties(context.clients.contacts, scope.actorContext, scope),
        ])
        return { forms, properties }
      }
      return { forms: await listNewsletterSignupForms(context.prisma, scope) }
    }),
  },
  {
    name: 'nessie_newsletter_signup_form_write',
    title: 'Create, update or delete a newsletter signup form',
    description: 'Manage newsletter signup forms (`action`: create with create fields; update with `formId` + `changes`; '
      + 'delete with `formId`, deleting its signups and using the delete runner).',
    effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    openWorld: true,
    inputSchema: {
      action: FormWriteAction,
      formId: FormId.optional(),
      changes: Changes.optional(),
      ...Object.fromEntries(Object.entries(NewsletterSignupFormCreateSchema.shape).map(([k, v]) => [k, v.optional()])),
    },
    run: (context, { action: rawAction, formId, changes, ...rest }) => {
      const parsedAction = FormWriteAction.safeParse(rawAction)
      if (parsedAction.success && parsedAction.data === 'delete') {
        return withPublicFormScope(context, 'clients_write', async (scope) => {
          await deleteSignupForm(context.prisma, scope.actorContext, scope, FormId.parse(formId))
          return { deleted: true }
        })
      }
      return withPublicFormSettings(context, (contacts, actor, scope) => {
        const action = FormWriteAction.parse(rawAction)
        if (action === 'create') {
          return createSignupForm(contacts, actor, scope, NewsletterSignupFormCreateSchema.parse(rest))
        }
        return updatePublicForm(context, () => updateSignupForm(
          contacts, actor, scope, FormId.parse(formId), NewsletterSignupFormUpdateSchema.parse(changes),
        ))
      })
    },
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
      listSignups(context.prisma, scope.actorContext, scope, formId as string,
        NewsletterSignupQuerySchema.parse(query))),
  },
  {
    name: 'nessie_newsletter_signup_act',
    title: 'Resend confirmation or delete a newsletter signup',
    description: 'Act on a signup row (`action: "resend"`, requires `clients_send`, queues another confirmation email; '
      + '`action: "delete"`, requires `clients_write` and uses the delete runner, removes the row).',
    effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    openWorld: true,
    inputSchema: { action: SignupActAction, formId: FormId, signupId: SignupId },
    run: (context, { action: rawAction, formId, signupId }) => {
      const parsedAction = SignupActAction.safeParse(rawAction)
      if (parsedAction.success && parsedAction.data === 'resend') {
        return withPublicFormScope(context, 'clients_send', (scope) =>
          resendSignup(context.prisma, scope.actorContext, scope, FormId.parse(formId), SignupId.parse(signupId)))
      }
      return withPublicFormScope(context, 'clients_write', async (scope) => {
        SignupActAction.parse(rawAction)
        await deleteSignup(context.prisma, scope.actorContext, scope, FormId.parse(formId), SignupId.parse(signupId))
        return { deleted: true }
      })
    },
  },
]
