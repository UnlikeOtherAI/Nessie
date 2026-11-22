import {
  ContactFormCreateSchema,
  ContactFormUpdateSchema,
  contactFormPageUrl,
  renderContactFormEmbedCode,
} from '@nessie/schemas'
import { contactFormNotFound, contactFormPublicView, loadContactFormPublicForm, readContactForm } from '@nessie/team-admin'
import { z } from 'zod'

import { createForm, deleteForm, deleteSubmission, updateForm } from '../../services/comms/contact-forms/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import {
  publicFormOrigins, updatePublicForm, withPublicFormScope, withPublicFormSettings,
} from './clients-public-form-access.js'

const FormId = z.string().uuid().describe('A form id from nessie_contactform_list.')

export const clientsContactFormAdminTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_contactform_get',
    title: 'Read a contact form',
    description: 'Read a contact form’s settings, HTML embed code and hosted address. Find the form with nessie_contactform_list.',
    effect: 'read',
    inputSchema: { formId: FormId },
    run: (context, { formId }) => withPublicFormScope(context, 'clients_read', async (scope) => {
      const form = await readContactForm(context.prisma, scope, formId as string)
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
    name: 'nessie_contactform_create',
    title: 'Create a contact form',
    description: 'Create a contact form with default fields, including optional marketing consent. Choose a consent-required list or set listId to null to create one.',
    effect: 'write',
    openWorld: true,
    inputSchema: ContactFormCreateSchema.shape,
    run: (context, input) => withPublicFormSettings(context, true, (contacts, actor, scope) =>
      createForm(contacts, actor, scope, ContactFormCreateSchema.parse(input))),
  },
  {
    name: 'nessie_contactform_update',
    title: 'Update a contact form',
    description: 'Change a contact form’s settings. Read it first with nessie_contactform_get, and pass the complete ordered array if replacing fields.',
    effect: 'write',
    openWorld: true,
    inputSchema: { formId: FormId, changes: ContactFormUpdateSchema },
    run: (context, { formId, changes }) => withPublicFormSettings(
      context,
      Boolean((changes as { notifyConnectionId?: string } | undefined)?.notifyConnectionId),
      (contacts, actor, scope) => updatePublicForm(context, () => updateForm(
        contacts, actor, scope, formId as string, ContactFormUpdateSchema.parse(changes),
      )),
    ),
  },
  {
    name: 'nessie_contactform_delete',
    title: 'Delete a contact form',
    description: 'Delete a contact form and its submissions. Find the form with nessie_contactform_list.',
    effect: 'delete',
    inputSchema: { formId: FormId },
    run: (context, { formId }) => withPublicFormScope(context, 'clients_write', async (scope) => {
      await deleteForm(context.prisma, context.actorContext, scope, formId as string)
      return { deleted: true }
    }),
  },
  {
    name: 'nessie_contactform_submission_delete',
    title: 'Delete a contact form submission',
    description: 'Delete a submission from its form. Find the submission with nessie_contactform_submission_list.',
    effect: 'delete',
    inputSchema: { formId: FormId, submissionId: z.string().uuid() },
    run: (context, { formId, submissionId }) => withPublicFormScope(context, 'clients_write', async (scope) => {
      await deleteSubmission(context.prisma, context.actorContext, scope, formId as string, submissionId as string)
      return { deleted: true }
    }),
  },
]
