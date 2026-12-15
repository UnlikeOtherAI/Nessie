import {
  NewsletterAudienceRequestSchema,
  NewsletterResumeRequestSchema,
  NewsletterScheduleSchema,
  NewsletterSendSchema,
  NewsletterTestSchema,
} from '@nessie/schemas'
import { NewsletterError } from '@nessie/team-admin'
import { z } from 'zod'

import { resolveNewsletterAudience } from '../../services/comms/newsletter/audience.js'
import { resumeNewsletterCampaign } from '../../services/comms/newsletter/resume.js'
import { admitCampaign, sendTest } from '../../services/comms/newsletter/service.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { CampaignIdSchema, withNewsletterRuntime } from './clients-newsletter-runtime.js'

const Language = NewsletterSendSchema.shape.language.describe('The language of the email’s footer and its '
  + 'unsubscribe page: the one the person reads Nessie in, as the page sends its own.')
const At = z.string().datetime({ offset: true })
  .describe('ISO 8601 timestamp with Z or offset to schedule instead of sending immediately.')

const publicOrigin = (context: McpToolContext) => {
  if (!context.publicOrigin) {
    throw new NewsletterError('NEWSLETTER_NOT_READY', 'The server could not determine its public origin')
  }
  return context.publicOrigin
}

const SendMode = z.enum(['send', 'test', 'resume']).default('send')

export const clientsNewsletterSendingTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_campaign_audience_resolve', title: 'Resolve a newsletter audience',
    effect: 'write', openWorld: true,
    description: 'Work out who will receive this draft and why others are skipped, using your CRM access. '
      + 'Repeat until state is ready, then review the counts before sending or scheduling.',
    inputSchema: { campaignId: CampaignIdSchema, ...NewsletterAudienceRequestSchema.shape },
    run: (context, { campaignId, ...args }) => withNewsletterRuntime(context, 'clients_write', (scope, runtime) =>
      resolveNewsletterAudience({ contacts: runtime.contacts }, scope.actorContext, scope,
        CampaignIdSchema.parse(campaignId), NewsletterAudienceRequestSchema.parse(args).restart === true)),
  },
  {
    name: 'nessie_newsletter_campaign_send', title: 'Send, schedule, test-send or resume a newsletter',
    effect: 'write', openWorld: true,
    description: 'Deliver a newsletter campaign (`clients_send`): `mode: "send"` (default; omit `at` to send now or '
      + 'pass `at` to schedule, with `language` after resolving audience); `mode: "test"` sends a test copy to your '
      + 'account email (`language`); `mode: "resume"` rechecks and resumes a held send (passing expectedEpochId, '
      + 'contentRevision, etc. from nessie_newsletter_campaign_get).',
    inputSchema: {
      mode: SendMode.optional(),
      campaignId: CampaignIdSchema,
      language: Language.optional(),
      at: At.optional(),
      ...Object.fromEntries(Object.entries(NewsletterResumeRequestSchema.shape).map(([k, v]) => [k, v.optional()])),
    },
    run: (context, { mode: rawMode, campaignId, ...args }) => withNewsletterRuntime<unknown>(context, 'clients_send', (scope, runtime) => {
      const mode = SendMode.parse(rawMode)
      const id = CampaignIdSchema.parse(campaignId)
      if (mode === 'test') {
        return sendTest(runtime.sending, scope.actorContext, scope, {
          adminOrigin: runtime.adminOrigin(),
          apiOrigin: publicOrigin(context),
          campaignId: id,
          language: NewsletterTestSchema.parse({ language: args.language }).language,
        })
      }
      if (mode === 'resume') {
        if (!context.humanAuthority) throw new NewsletterError('NEWSLETTER_NOT_READY', 'Access could not be confirmed')
        return resumeNewsletterCampaign(runtime.contacts, context.humanAuthority, scope.actorContext, scope, id,
          NewsletterResumeRequestSchema.parse(args))
      }
      if (args.at !== undefined) {
        const utc = new Date(At.parse(args.at)).toISOString()
        const { at, language } = NewsletterScheduleSchema.parse({ at: utc, language: args.language })
        return admitCampaign(runtime.sending, scope.actorContext, scope, {
          apiOrigin: publicOrigin(context), campaignId: id, language, scheduleAt: new Date(at),
        })
      }
      return admitCampaign(runtime.sending, scope.actorContext, scope, {
        apiOrigin: publicOrigin(context),
        campaignId: id,
        language: NewsletterSendSchema.parse({ language: args.language }).language,
        scheduleAt: null,
      })
    }),
  },
]
