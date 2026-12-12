import {
  ContactFormCreateSchema,
  ContactFormSubmissionQuerySchema,
  ContactFormUpdateSchema,
  contactFormPageUrl,
  renderContactFormEmbedCode,
} from '@nessie/schemas'
import {
  contactFormNotFound, contactFormPublicView, listContactForms, loadContactFormPublicForm, readContactForm,
} from '@nessie/team-admin'
import { z } from 'zod'

import {
  createForm, deleteForm, deleteSubmission, listSubmissions, markSubmissionRead, readSubmission, updateForm,
} from '../../services/comms/contact-forms/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import {
  publicFormOrigins, updatePublicForm, withPublicFormScope, withPublicFormSettings,
} from './clients-public-form-access.js'

const FormId = z.string().uuid().describe('A form id from nessie_contactform_get.')
const SubmissionId = z.string().uuid().describe('A submission id from nessie_contactform_submission_get.')
const FormWriteAction = z.enum(['create', 'update', 'delete'])
const SubmissionAction = z.enum(['acknowledge', 'delete'])

export const clientsContactFormAdminTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_contactform_get',
    title: 'List or read contact forms',
    description: 'Omit `formId` to list the team’s contact forms; pass `formId` to read one contact form’s settings, '
      + 'HTML embed code and hosted address.',
    effect: 'read',
    inputSchema: { formId: FormId.optional() },
    run: (context, { formId }) => withPublicFormScope(context, 'clients_read', async (scope) => {
      if (formId === undefined) {
        return { forms: await listContactForms(context.prisma, scope) }
      }
      const form = await readContactForm(context.prisma, scope, FormId.parse(formId))
      const publicForm = await loadContactFormPublicForm(context.prisma, form.id)
      if (!publicForm) throw contactFormNotFound()
      const origins = publicFormOrigins(context)
      return {
        ...form,
        embedCode: renderContactFormEmbedCode(contactFormPublicView(publicForm), origins),
        pageUrl: contactFormPageUrl(origins, form.id),
      }
    }),
  },
  {
    name: 'nessie_contactform_write',
    title: 'Create, update or delete a contact form',
    description: 'Manage contact forms (`action`: create with create fields; update with `formId` + `changes`; '
      + 'delete with `formId`, deleting its submissions and using the delete runner).',
    effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    openWorld: true,
    inputSchema: {
      action: FormWriteAction,
      formId: FormId.optional(),
      changes: ContactFormUpdateSchema.optional(),
      ...Object.fromEntries(Object.entries(ContactFormCreateSchema.shape).map(([k, v]) => [k, v.optional()])),
    },
    run: (context, { action: rawAction, formId, changes, ...rest }) => {
      const parsedAction = FormWriteAction.safeParse(rawAction)
      if (parsedAction.success && parsedAction.data === 'delete') {
        return withPublicFormScope(context, 'clients_write', async (scope) => {
          await deleteForm(context.prisma, scope.actorContext, scope, FormId.parse(formId))
          return { deleted: true }
        })
      }
      return withPublicFormSettings(context, (contacts, actor, scope) => {
        const action = FormWriteAction.parse(rawAction)
        if (action === 'create') {
          return createForm(contacts, actor, scope, ContactFormCreateSchema.parse(rest))
        }
        return updatePublicForm(context, () => updateForm(
          contacts, actor, scope, FormId.parse(formId), ContactFormUpdateSchema.parse(changes),
        ))
      })
    },
  },
  {
    name: 'nessie_contactform_submission_get',
    title: 'List or read contact form submissions',
    description: 'Omit `submissionId` to list submissions for `formId` (with optional `filter`, `q`, `cursor`); '
      + 'pass `submissionId` to read one submission.',
    effect: 'read',
    inputSchema: {
      formId: FormId,
      submissionId: SubmissionId.optional(),
      cursor: ContactFormSubmissionQuerySchema.shape.cursor,
      filter: ContactFormSubmissionQuerySchema.shape.filter,
      q: ContactFormSubmissionQuerySchema.shape.q,
    },
    run: (context, { formId, submissionId, ...query }) => withPublicFormScope(context, 'clients_read', async (scope) => {
      const id = FormId.parse(formId)
      if (submissionId !== undefined) {
        return readSubmission(context.prisma, scope.actorContext, scope, id, SubmissionId.parse(submissionId))
      }
      return listSubmissions(context.prisma, scope.actorContext, scope, id,
        ContactFormSubmissionQuerySchema.parse(query))
    }),
  },
  {
    name: 'nessie_contactform_submission_act',
    title: 'Mark read or delete a contact form submission',
    description: 'Act on a contact form submission (`action: "acknowledge"` marks read; '
      + '`action: "delete"`, uses the delete runner, deletes the submission).',
    effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    inputSchema: { action: SubmissionAction, formId: FormId, submissionId: SubmissionId },
    run: (context, { action: rawAction, formId, submissionId }) => withPublicFormScope(context, 'clients_write', async (scope) => {
      const action = SubmissionAction.parse(rawAction)
      const id = FormId.parse(formId)
      const subId = SubmissionId.parse(submissionId)
      if (action === 'acknowledge') {
        return markSubmissionRead(context.prisma, scope.actorContext, scope, id, subId)
      }
      await deleteSubmission(context.prisma, scope.actorContext, scope, id, subId)
      return { deleted: true }
    }),
  },
]
