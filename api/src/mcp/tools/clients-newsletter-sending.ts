import {
  NewsletterAudienceRequestSchema,
  NewsletterResendSchema,
  NewsletterResumeRequestSchema,
  NewsletterScheduleSchema,
  NewsletterSendSchema,
  NewsletterTestSchema,
} from '@nessie/schemas'
import { NewsletterError, readNewsletterSendAuthorization } from '@nessie/team-admin'

import { resolveNewsletterAudience } from '../../services/comms/newsletter/audience.js'
import { resumeNewsletterCampaign } from '../../services/comms/newsletter/resume.js'
import { admitCampaign, resendCampaign, sendTest, unscheduleCampaign } from '../../services/comms/newsletter/service.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { CampaignIdSchema, withNewsletter, withNewsletterRuntime } from './clients-newsletter-runtime.js'

const publicOrigin = (context: McpToolContext) => {
  if (!context.publicOrigin) {
    throw new NewsletterError('NEWSLETTER_NOT_READY', 'The server could not determine its public origin')
  }
  return context.publicOrigin
}

export const clientsNewsletterSendingTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_campaign_audience_resolve', title: 'Resolve a newsletter audience',
    effect: 'write', openWorld: true,
    description: 'Work out who will receive this draft and why others are skipped, using your CRM access. '
      + 'Repeat until state is ready, then review the counts before sending or scheduling.',
    inputSchema: { campaignId: CampaignIdSchema, ...NewsletterAudienceRequestSchema.shape },
    run: (context, { campaignId, ...args }) => withNewsletterRuntime(context, 'clients_write', (scope, runtime) =>
      resolveNewsletterAudience({ contacts: runtime.contacts }, context.actorContext, scope,
        CampaignIdSchema.parse(campaignId), NewsletterAudienceRequestSchema.parse(args).restart === true)),
  },
  {
    name: 'nessie_newsletter_campaign_send', title: 'Send a newsletter', effect: 'write', openWorld: true,
    description: 'Send this draft using its configured mailbox. First finish nessie_newsletter_campaign_audience_resolve '
      + 'as the sender and review the counts.',
    inputSchema: { campaignId: CampaignIdSchema, ...NewsletterSendSchema.shape },
    run: (context, { campaignId, ...args }) => withNewsletterRuntime(context, 'clients_send', (scope, runtime) =>
      admitCampaign(runtime.sending, context.actorContext, scope, {
        apiOrigin: publicOrigin(context),
        campaignId: CampaignIdSchema.parse(campaignId),
        language: NewsletterSendSchema.parse(args).language,
        scheduleAt: null,
      })),
  },
  {
    name: 'nessie_newsletter_campaign_schedule', title: 'Schedule a newsletter', effect: 'write', openWorld: true,
    description: 'Schedule this draft for a future ISO 8601 time. First finish '
      + 'nessie_newsletter_campaign_audience_resolve as the sender and review the counts.',
    inputSchema: { campaignId: CampaignIdSchema, ...NewsletterScheduleSchema.shape },
    run: (context, { campaignId, ...args }) => withNewsletterRuntime(context, 'clients_send', (scope, runtime) => {
      const { at, language } = NewsletterScheduleSchema.parse(args)
      return admitCampaign(runtime.sending, context.actorContext, scope, {
        apiOrigin: publicOrigin(context), campaignId: CampaignIdSchema.parse(campaignId), language,
        scheduleAt: new Date(at),
      })
    }),
  },
  {
    name: 'nessie_newsletter_campaign_unschedule', title: 'Unschedule a newsletter', effect: 'write',
    description: 'Cancel the schedule and return the campaign to draft. Resolve its audience again before sending.',
    inputSchema: { campaignId: CampaignIdSchema },
    run: (context, { campaignId }) => withNewsletter(context, 'clients_write', (scope) =>
      unscheduleCampaign(context.prisma, context.actorContext, scope, CampaignIdSchema.parse(campaignId))),
  },
  {
    name: 'nessie_newsletter_campaign_test_send', title: 'Send a newsletter test', effect: 'write', openWorld: true,
    description: 'Send a test copy through the campaign’s mailbox to your own account email address.',
    inputSchema: { campaignId: CampaignIdSchema, ...NewsletterTestSchema.shape },
    run: (context, { campaignId, ...args }) => withNewsletterRuntime(context, 'clients_send', (scope, runtime) =>
      sendTest(runtime.sending, context.actorContext, scope, { adminOrigin: runtime.adminOrigin(),
        apiOrigin: publicOrigin(context), campaignId: CampaignIdSchema.parse(campaignId),
        language: NewsletterTestSchema.parse(args).language })),
  },
  {
    name: 'nessie_newsletter_campaign_resend', title: 'Prepare a newsletter resend', effect: 'write',
    description: 'Create a resend draft for people who did not open the original, joined since, or both. '
      + 'Check counts with nessie_newsletter_report_read, then resolve the new draft’s audience before sending.',
    inputSchema: { campaignId: CampaignIdSchema, ...NewsletterResendSchema.innerType().shape },
    run: (context, { campaignId, ...args }) => withNewsletter(context, 'clients_send', (scope) =>
      resendCampaign(context.prisma, context.actorContext, scope, CampaignIdSchema.parse(campaignId),
        NewsletterResendSchema.parse(args))),
  },
  {
    name: 'nessie_newsletter_campaign_send_authorization_get', title: 'Read newsletter send authorization', effect: 'read',
    description: 'Read a campaign’s send authorization, including the epoch and content revision for a held send.',
    inputSchema: { campaignId: CampaignIdSchema },
    run: (context, { campaignId }) => withNewsletter(context, 'clients_read', (scope) =>
      readNewsletterSendAuthorization(context.prisma, scope, CampaignIdSchema.parse(campaignId))),
  },
  {
    name: 'nessie_newsletter_campaign_resume', title: 'Resume a held newsletter', effect: 'write', openWorld: true,
    description: 'Recheck and resume a held send with the epoch and content revision from '
      + 'nessie_newsletter_campaign_send_authorization_get and sender from nessie_newsletter_campaign_get. '
      + 'Repeat with the returned reviewId until complete.',
    inputSchema: { campaignId: CampaignIdSchema, ...NewsletterResumeRequestSchema.shape },
    run: (context, { campaignId, ...args }) => withNewsletterRuntime(context, 'clients_send', (scope, runtime) => {
      if (!context.humanAuthority) throw new NewsletterError('NEWSLETTER_NOT_READY', 'Access could not be confirmed')
      return resumeNewsletterCampaign(runtime.contacts, context.humanAuthority, context.actorContext, scope,
        CampaignIdSchema.parse(campaignId), NewsletterResumeRequestSchema.parse(args))
    }),
  },
]
