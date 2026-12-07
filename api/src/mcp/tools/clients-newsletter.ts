import {
  ContactFormSubmissionQuerySchema,
  NewsletterDuplicateSchema,
  NewsletterCampaignUpdateSchema,
  NewsletterRecipientQuerySchema,
  newsletterDesignerView,
  newsletterMissingSteps,
  type NewsletterCampaignStart,
} from '@nessie/schemas'
import {
  listContactForms,
  listNewsletterCampaigns,
  listNewsletterRecipients,
  readNewsletterCampaign,
  readNewsletterReport,
  readNewsletterSendAuthorization,
} from '@nessie/team-admin'
import { z } from 'zod'

import { listSubmissions, markSubmissionRead, readSubmission } from '../../services/comms/contact-forms/service.js'
import { listVisibleCustomerAuthorities } from '../../services/comms/customer-authority-access.js'
import {
  createCampaign, deleteCampaign, duplicateCampaign, updateCampaign,
} from '../../services/comms/newsletter/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import { clientsNewsletterContentTools } from './clients-newsletter-content.js'
import { clientsNewsletterDesignTools } from './clients-newsletter-designs.js'
import { CampaignIdSchema, withNewsletter } from './clients-newsletter-runtime.js'
import { clientsNewsletterSendingTools } from './clients-newsletter-sending.js'
import { clientsNewsletterSettingsTools } from './clients-newsletter-settings.js'

const FormIdSchema = z.string().uuid().describe('A form id from nessie_contactform_list.')

/** Paired credentials with an explicit clients_send grant can send as their person. */
export const clientsNewsletterTools = (): McpToolDefinition[] => [
  {
    description: 'List the team’s newsletter campaigns: drafts, scheduled, sending and sent, newest created first, '
      + 'each with its counts. Performance averages are the mean of each sent campaign’s opened, clicked and '
      + 'unsubscribed over delivered (sent − bounced), over sent campaigns in its range. A resend names the campaign it re-sends.',
    effect: 'read',
    inputSchema: {},
    title: 'List newsletter campaigns',
    name: 'nessie_newsletter_campaign_list',
    run: (context) => withNewsletter(context, 'clients_read', async (scope) => {
      return { campaigns: await listNewsletterCampaigns(context.prisma, scope) }
    }),
  },
  {
    description: 'Read one newsletter campaign as the newsletter page shows it, email included: `needs` lists what a '
      + 'draft still needs before it can go, `resend` names the campaign a resend re-sends, and a sending one carries '
      + '`sendAuthorization` (status required: held until nessie_newsletter_campaign_resume).',
    effect: 'read',
    inputSchema: { campaignId: CampaignIdSchema },
    title: 'Read a newsletter campaign',
    name: 'nessie_newsletter_campaign_get',
    run: (context, input) => withNewsletter(context, 'clients_read', async (scope) => {
      const campaign = await readNewsletterCampaign(context.prisma, scope, input.campaignId as string)
      return {
        ...campaign,
        designer: newsletterDesignerView({
          document: campaign.content, subject: campaign.subject, previewText: campaign.previewText,
        }),
        needs: campaign.status === 'draft' ? newsletterMissingSteps(campaign) : [],
        ...(campaign.status === 'sending'
          ? { sendAuthorization: await readNewsletterSendAuthorization(context.prisma, scope, campaign.id) } : {}),
      }
    }),
  },
  {
    description:
      'Start a draft newsletter campaign, blank or from a template or another campaign’s email. For a ready-made '
      + 'design, start it blank and use nessie_newsletter_design_use.',
    effect: 'write',
    inputSchema: {
      fromCampaignId: z.string().uuid().optional().describe('Start from a copy of this campaign’s email.'),
      listId: z.string().uuid().nullable().optional()
        .describe('The contact list it goes to, from nessie_clients_contactlists_list.'),
      name: z.string().trim().min(1).max(200).describe('The team’s name for it; recipients see the subject.'),
      templateId: z.string().uuid().optional().describe('Start from this saved template.'),
    },
    title: 'Start a newsletter campaign',
    name: 'nessie_newsletter_campaign_create',
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      if (input.templateId && input.fromCampaignId) {
        return { code: 'VALIDATION_ERROR', error: 'Name one starting point: templateId or fromCampaignId.' }
      }
      const start: NewsletterCampaignStart = typeof input.templateId === 'string'
        ? { kind: 'template', templateId: input.templateId }
        : typeof input.fromCampaignId === 'string'
          ? { campaignId: input.fromCampaignId, kind: 'campaign' }
          : { kind: 'blank' }
      return createCampaign(context.prisma, scope.actorContext,
        scope, {
          listId: (input.listId as string | null | undefined) ?? null,
          name: input.name as string,
          start,
        })
    }),
  },
  {
    name: 'nessie_newsletter_campaign_duplicate',
    title: 'Duplicate a newsletter campaign',
    description: 'Make a draft copy of a campaign, including the email, subject, preview text, from name, contact list '
      + 'and sender. Get the campaign id from nessie_newsletter_campaign_list and give the copy a name.',
    effect: 'write',
    inputSchema: { campaignId: CampaignIdSchema, ...NewsletterDuplicateSchema.shape },
    run: (context, { campaignId, ...input }) => withNewsletter(context, 'clients_write', (scope) =>
      duplicateCampaign(context.prisma, scope.actorContext, scope, campaignId as string,
        NewsletterDuplicateSchema.parse(input).name)),
  },
  {
    description:
      'Change a campaign’s name or follow-up agent. For a draft you can also change the subject, preview text, '
      + 'from name, list and sender. Find agents with nessie_newsletter_agents_list. Pass null to clear the agent, list or sender.',
    effect: 'write',
    inputSchema: {
      campaignId: CampaignIdSchema,
      ...NewsletterCampaignUpdateSchema.innerType().shape,
      listId: NewsletterCampaignUpdateSchema.innerType().shape.listId
        .describe('A contact list from nessie_clients_contactlists_list, or null. A resend keeps its own.'),
      senderConnectionId: NewsletterCampaignUpdateSchema.innerType().shape.senderConnectionId
        .describe('A mailbox from nessie_newsletter_senders_list, or null.'),
    },
    title: 'Update a newsletter campaign',
    name: 'nessie_newsletter_campaign_update',
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      const { campaignId, ...fields } = input
      // The route's own schema, so the limits are the designer's.
      const patch = NewsletterCampaignUpdateSchema.safeParse(fields)
      if (!patch.success) return { code: 'VALIDATION_ERROR', error: patch.error.issues[0]?.message ?? 'Invalid change.' }
      return updateCampaign(context.prisma, scope.actorContext,
        scope, campaignId as string, patch.data)
    }),
  },
  {
    description:
      'Read what came of a sent or sending campaign: delivered, opened, clicked, bounced and unsubscribed, the '
      + 'links by clicks and why people left.',
    effect: 'read',
    inputSchema: { campaignId: CampaignIdSchema },
    title: 'Read a newsletter report',
    name: 'nessie_newsletter_report_read',
    run: (context, input) => withNewsletter(context, 'clients_read', async (scope) => {
      const authority = (await listVisibleCustomerAuthorities(context.prisma, scope.actorContext))
        .find((row) => row.teamId === scope.teamId)
      return readNewsletterReport(context.prisma, scope, input.campaignId as string,
        authority?.id ?? null)
    }),
  },
  {
    description:
      'List a campaign’s recipients a page at a time: address, name, what became of the email, opens, clicks '
      + 'and unsubscribes. For the next page, pass the answer’s meta.nextCursor as `cursor`.',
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
    run: (context, input) => withNewsletter(context, 'clients_read', async (scope) => {
      const { campaignId, ...query } = input
      return listNewsletterRecipients(context.prisma, scope, campaignId as string,
        NewsletterRecipientQuerySchema.parse(query))
    }),
  },
  {
    name: 'nessie_newsletter_campaign_delete', title: 'Delete a newsletter draft', effect: 'delete',
    description: 'Delete a draft campaign by id from nessie_newsletter_campaign_list.',
    inputSchema: { campaignId: CampaignIdSchema },
    run: (context, { campaignId }) => withNewsletter(context, 'clients_write', async (scope) => {
      await deleteCampaign(context.prisma, scope.actorContext, scope, CampaignIdSchema.parse(campaignId))
      return { deleted: true }
    }),
  },
  ...clientsNewsletterContentTools(),
  ...clientsNewsletterDesignTools(),
  ...clientsNewsletterSendingTools(),
  ...clientsNewsletterSettingsTools(),
  {
    description: 'List the team’s contact forms.',
    effect: 'read',
    inputSchema: {},
    title: 'List contact forms',
    name: 'nessie_contactform_list',
    run: (context) => withNewsletter(context, 'clients_read', async (scope) => {
      return { forms: await listContactForms(context.prisma, scope) }
    }),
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
    run: (context, input) => withNewsletter(context, 'clients_read', async (scope) => {
      const { formId, ...query } = input
      return listSubmissions(context.prisma, scope.actorContext, scope, formId as string,
        ContactFormSubmissionQuerySchema.parse(query))
    }),
  },
  {
    description: 'Read one contact form submission.',
    effect: 'read',
    inputSchema: { formId: FormIdSchema, submissionId: z.string().uuid() },
    title: 'Read a form submission',
    name: 'nessie_contactform_submission_get',
    run: (context, input) => withNewsletter(context, 'clients_read', async (scope) => {
      return readSubmission(context.prisma, scope.actorContext, scope,
        input.formId as string, input.submissionId as string)
    }),
  },
  {
    description: 'Mark a contact form submission as read.',
    effect: 'write',
    inputSchema: { formId: FormIdSchema, submissionId: z.string().uuid() },
    title: 'Mark a form submission read',
    name: 'nessie_contactform_submission_acknowledge',
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      return markSubmissionRead(context.prisma, scope.actorContext, scope,
        input.formId as string, input.submissionId as string)
    }),
  },
]
