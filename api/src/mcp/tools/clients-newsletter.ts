import {
  NewsletterCampaignUpdateSchema,
  NewsletterDuplicateSchema,
  NewsletterRecipientQuerySchema,
  NewsletterResendSchema,
  newsletterDesignerView,
  newsletterMissingSteps,
  type NewsletterCampaignStart,
} from '@nessie/schemas'
import {
  listNewsletterCampaigns,
  listNewsletterRecipients,
  readNewsletterCampaign,
  readNewsletterReport,
  readNewsletterSendAuthorization,
} from '@nessie/team-admin'
import { z } from 'zod'

import { listVisibleCustomerAuthorities } from '../../services/comms/customer-authority-access.js'
import {
  createCampaign, deleteCampaign, duplicateCampaign, resendCampaign, unscheduleCampaign, updateCampaign,
} from '../../services/comms/newsletter/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import { clientsNewsletterContentTools } from './clients-newsletter-content.js'
import { clientsNewsletterDesignTools } from './clients-newsletter-designs.js'
import { CampaignIdSchema, withNewsletter } from './clients-newsletter-runtime.js'
import { clientsNewsletterSendingTools } from './clients-newsletter-sending.js'
import { clientsNewsletterSettingsTools } from './clients-newsletter-settings.js'

const LifecycleAction = z.enum(['duplicate', 'unschedule', 'resend', 'delete'])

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
      + 'draft still needs before it can go, `resend` names the campaign a resend re-sends, and sending campaigns (or '
      + '`includeAuthorization: true`) include `sendAuthorization` (for nessie_newsletter_campaign_send mode resume).',
    effect: 'read',
    inputSchema: {
      campaignId: CampaignIdSchema,
      includeAuthorization: z.boolean().optional().describe('Always include sendAuthorization status and epochId.'),
    },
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
        ...(campaign.status === 'sending' || input.includeAuthorization === true
          ? { sendAuthorization: await readNewsletterSendAuthorization(context.prisma, scope, campaign.id) } : {}),
      }
    }),
  },
  {
    description:
      'Start a draft newsletter campaign, blank or from a template or another campaign’s email. For a ready-made '
      + 'design, start it blank and use nessie_newsletter_content_apply.',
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
      return createCampaign(context.prisma, scope.actorContext, scope, {
        listId: (input.listId as string | null | undefined) ?? null,
        name: input.name as string,
        start,
      })
    }),
  },
  {
    description:
      'Change a campaign’s name or follow-up agent. For a draft you can also change the subject, preview text, '
      + 'from name, list and sender. Find senders and agents in nessie_newsletter_settings_get.',
    effect: 'write',
    inputSchema: {
      campaignId: CampaignIdSchema,
      ...NewsletterCampaignUpdateSchema.innerType().shape,
      listId: NewsletterCampaignUpdateSchema.innerType().shape.listId
        .describe('A contact list from nessie_clients_contactlists_list, or null. A resend keeps its own.'),
      senderConnectionId: NewsletterCampaignUpdateSchema.innerType().shape.senderConnectionId
        .describe('A mailbox from nessie_newsletter_settings_get (senders), or null.'),
    },
    title: 'Update a newsletter campaign',
    name: 'nessie_newsletter_campaign_update',
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      const { campaignId, ...fields } = input
      const patch = NewsletterCampaignUpdateSchema.safeParse(fields)
      if (!patch.success) return { code: 'VALIDATION_ERROR', error: patch.error.issues[0]?.message ?? 'Invalid change.' }
      return updateCampaign(context.prisma, scope.actorContext, scope, campaignId as string, patch.data)
    }),
  },
  {
    name: 'nessie_newsletter_campaign_lifecycle',
    title: 'Duplicate, unschedule, resend or delete a newsletter',
    description: 'Lifecycle actions on a newsletter campaign (`action`: duplicate with `name`, unschedule to return '
      + 'scheduled to draft, resend with `name`/`includeNonOpeners`/`includeNewSubscribers`, or delete a draft using '
      + 'the delete runner).',
    effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    inputSchema: {
      action: LifecycleAction,
      campaignId: CampaignIdSchema,
      name: NewsletterDuplicateSchema.shape.name.optional(),
      ...Object.fromEntries(Object.entries(NewsletterResendSchema.innerType().shape).map(([k, v]) => [k, v.optional()])),
    },
    run: (context, { action: rawAction, campaignId, ...rest }) => withNewsletter(context, 'clients_write', async (scope) => {
      const action = LifecycleAction.parse(rawAction)
      const id = CampaignIdSchema.parse(campaignId)
      if (action === 'duplicate') {
        return duplicateCampaign(context.prisma, scope.actorContext, scope, id,
          NewsletterDuplicateSchema.parse({ name: rest.name }).name)
      }
      if (action === 'unschedule') {
        return unscheduleCampaign(context.prisma, scope.actorContext, scope, id)
      }
      if (action === 'resend') {
        return resendCampaign(context.prisma, scope.actorContext, scope, id, NewsletterResendSchema.parse(rest))
      }
      await deleteCampaign(context.prisma, scope.actorContext, scope, id)
      return { deleted: true }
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
      return readNewsletterReport(context.prisma, scope, input.campaignId as string, authority?.id ?? null)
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
  ...clientsNewsletterContentTools(),
  ...clientsNewsletterDesignTools(),
  ...clientsNewsletterSendingTools(),
  ...clientsNewsletterSettingsTools(),
]
