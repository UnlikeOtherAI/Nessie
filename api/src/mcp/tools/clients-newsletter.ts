import {
  ContactFormSubmissionQuerySchema,
  NewsletterCampaignUpdateSchema,
  NewsletterRecipientQuerySchema,
  type NewsletterCampaignStart,
} from '@nessie/schemas'
import {
  listContactForms,
  listNewsletterCampaigns,
  listNewsletterRecipients,
  readNewsletterCampaign,
  readNewsletterReport,
} from '@nessie/team-admin'
import { z } from 'zod'

import { listSubmissions, markSubmissionRead, readSubmission } from '../../services/comms/contact-forms/service.js'
import { listVisibleCustomerAuthorities } from '../../services/comms/customer-authority-access.js'
import { createCampaign, updateCampaign } from '../../services/comms/newsletter/service.js'
import { NOT_IN_CLIENTS, clientsCall, newsletterScope } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/**
 * Clients › Newsletter and contact forms.
 *
 * A program prepares a campaign; a person sends it
 * (docs/standards/newsletter.md). So there is no tool here that sends,
 * schedules, unschedules, sends a test, resends or deletes — the same line
 * Nessie's own agents stop at. The email itself is written in the newsletter
 * designer; a campaign started here can begin from a template or from a copy
 * of another campaign. Each tool calls the function the newsletter or contact
 * form route calls, which also leaves that route's audit entry.
 */

const CampaignIdSchema = z.string().uuid().describe('A campaign id from nessie_newsletter_campaign_list.')
const FormIdSchema = z.string().uuid().describe('A form id from nessie_contactform_list.')

export const clientsNewsletterTools = (): McpToolDefinition[] => [
  {
    description: 'List the team’s newsletter campaigns: drafts, scheduled, sending and sent.',
    effect: 'read',
    inputSchema: {},
    title: 'List newsletter campaigns',
    name: 'nessie_newsletter_campaign_list',
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      const scope = await newsletterScope(context.prisma, context.actorContext)
      return { campaigns: scope ? await listNewsletterCampaigns(context.prisma, scope) : [] }
    },
  },
  {
    description: 'Read one newsletter campaign as the newsletter page shows it, email included.',
    effect: 'read',
    inputSchema: { campaignId: CampaignIdSchema },
    title: 'Read a newsletter campaign',
    name: 'nessie_newsletter_campaign_get',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const scope = await newsletterScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => readNewsletterCampaign(context.prisma, scope, input.campaignId as string))
    },
  },
  {
    description:
      'Start a draft newsletter campaign, blank or from a template or a copy of another campaign. A person '
      + 'reviews and sends it in Nessie; nothing is sent from here.',
    effect: 'write',
    inputSchema: {
      fromCampaignId: z.string().uuid().optional().describe('Start from a copy of this campaign’s email.'),
      listId: z.string().uuid().nullable().optional().describe('The contact list it goes to.'),
      name: z.string().trim().min(1).max(200).describe('The team’s name for it; recipients see the subject.'),
      templateId: z.string().uuid().optional().describe('Start from this saved template.'),
    },
    title: 'Start a newsletter campaign',
    name: 'nessie_newsletter_campaign_create',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      if (input.templateId && input.fromCampaignId) {
        return { code: 'VALIDATION_ERROR', error: 'Name one starting point: templateId or fromCampaignId.' }
      }
      const start: NewsletterCampaignStart = typeof input.templateId === 'string'
        ? { kind: 'template', templateId: input.templateId }
        : typeof input.fromCampaignId === 'string'
          ? { campaignId: input.fromCampaignId, kind: 'campaign' }
          : { kind: 'blank' }
      const scope = await newsletterScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => createCampaign(context.prisma, context.actorContext, scope, {
        listId: (input.listId as string | null | undefined) ?? null,
        name: input.name as string,
        start,
      }))
    },
  },
  {
    description:
      'Change a campaign’s name, subject, preview text, from name, list or sender; null clears. The list, '
      + 'sender, from name, subject and preview text change only while it is a draft.',
    effect: 'write',
    inputSchema: {
      campaignId: CampaignIdSchema,
      fromName: z.string().trim().max(200).optional(),
      listId: z.string().uuid().nullable().optional(),
      name: z.string().trim().min(1).max(200).optional(),
      previewText: z.string().trim().max(500).optional(),
      senderConnectionId: z.string().uuid().nullable().optional().describe('A mailbox this account may send from.'),
      subject: z.string().trim().max(500).optional(),
    },
    title: 'Update a newsletter campaign',
    name: 'nessie_newsletter_campaign_update',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const { campaignId, ...fields } = input
      // The route's own schema, so the limits are the designer's.
      const patch = NewsletterCampaignUpdateSchema.safeParse(fields)
      if (!patch.success) return { code: 'VALIDATION_ERROR', error: patch.error.issues[0]?.message ?? 'Invalid change.' }
      const scope = await newsletterScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => updateCampaign(context.prisma, context.actorContext, scope,
        campaignId as string, patch.data))
    },
  },
  {
    description:
      'Read what came of a sent or sending campaign: delivered, opened, clicked, bounced and unsubscribed, the '
      + 'links by clicks and why people left.',
    effect: 'read',
    inputSchema: { campaignId: CampaignIdSchema },
    title: 'Read a newsletter report',
    name: 'nessie_newsletter_report_read',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const scope = await newsletterScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      const authority = (await listVisibleCustomerAuthorities(context.prisma, context.actorContext))
        .find((row) => row.teamId === scope.teamId)
      return clientsCall(() => readNewsletterReport(context.prisma, scope, input.campaignId as string,
        authority?.id ?? null))
    },
  },
  {
    description:
      'List a campaign’s recipients a page at a time: address, name, what became of the email, opens, clicks '
      + 'and unsubscribes. Pass `nextCursor` back for the next page.',
    effect: 'read',
    inputSchema: {
      campaignId: CampaignIdSchema,
      cursor: NewsletterRecipientQuerySchema.shape.cursor,
      filter: NewsletterRecipientQuerySchema.shape.filter,
      limit: z.number().int().min(1).max(100).optional(),
      q: NewsletterRecipientQuerySchema.shape.q,
    },
    title: 'List newsletter recipients',
    name: 'nessie_newsletter_recipients_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const { campaignId, ...query } = input
      const scope = await newsletterScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => listNewsletterRecipients(context.prisma, scope, campaignId as string,
        NewsletterRecipientQuerySchema.parse(query)))
    },
  },
  {
    description: 'List the team’s contact forms.',
    effect: 'read',
    inputSchema: {},
    title: 'List contact forms',
    name: 'nessie_contactform_list',
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      const scope = await newsletterScope(context.prisma, context.actorContext)
      return { forms: scope ? await listContactForms(context.prisma, scope) : [] }
    },
  },
  {
    description:
      'List a contact form’s submissions, newest first. `filter` narrows to unread ones; `q` searches them.',
    effect: 'read',
    inputSchema: {
      cursor: ContactFormSubmissionQuerySchema.shape.cursor,
      filter: ContactFormSubmissionQuerySchema.shape.filter,
      formId: FormIdSchema,
      q: ContactFormSubmissionQuerySchema.shape.q,
    },
    title: 'List form submissions',
    name: 'nessie_contactform_submission_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const { formId, ...query } = input
      const scope = await newsletterScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => listSubmissions(context.prisma, context.actorContext, scope, formId as string,
        ContactFormSubmissionQuerySchema.parse(query)))
    },
  },
  {
    description: 'Read one contact form submission.',
    effect: 'read',
    inputSchema: { formId: FormIdSchema, submissionId: z.string().uuid() },
    title: 'Read a form submission',
    name: 'nessie_contactform_submission_get',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const scope = await newsletterScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => readSubmission(context.prisma, context.actorContext, scope,
        input.formId as string, input.submissionId as string))
    },
  },
  {
    description: 'Mark a contact form submission as read.',
    effect: 'write',
    inputSchema: { formId: FormIdSchema, submissionId: z.string().uuid() },
    title: 'Mark a form submission read',
    name: 'nessie_contactform_submission_acknowledge',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const scope = await newsletterScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => markSubmissionRead(context.prisma, context.actorContext, scope,
        input.formId as string, input.submissionId as string))
    },
  },
]
