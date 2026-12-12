import { NEWSLETTER_CONTENT_EDIT_CALLS, NEWSLETTER_CONTENT_EDIT_REFERENCE } from '@nessie/runtime'
import {
  NEWSLETTER_DESIGNER_BLOCK_REFERENCE,
  NewsletterContentWriteSchema,
  runNewsletterDesignerCall,
} from '@nessie/schemas'
import {
  NewsletterDesignRequestSchema,
  NewsletterDesignRequestShape,
  designMetaPatch,
  makeNewsletterDesignEmail,
} from '@nessie/newsletter-designs'
import {
  editNewsletterContent,
  findNewsletterPictures,
  newsletterPictureIdsIn,
  NewsletterError,
  readNewsletterCampaign,
  readNewsletterSettings,
  startNewsletterContent,
  writeNewsletterContent,
} from '@nessie/team-admin'
import { z } from 'zod'

import { updateCampaign } from '../../services/comms/newsletter/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import { CampaignIdSchema, withNewsletter } from './clients-newsletter-runtime.js'

const ContentInput = z.object({
  campaignId: CampaignIdSchema,
  baseRevision: NewsletterContentWriteSchema.shape.baseRevision,
  blocks: z.array(z.record(z.unknown())).describe(NEWSLETTER_DESIGNER_BLOCK_REFERENCE),
  style: z.record(z.unknown()).optional()
    .describe('fontFamily, headingFontFamily (Google Fonts families), accentColor, backgroundColor, cardColor, '
      + 'textColor (#rrggbb) and buttonShape (square|rounded|pill); name only what changes.'),
}).strict()

const EditInput = z.object({
  campaignId: CampaignIdSchema,
  baseRevision: NewsletterContentWriteSchema.shape.baseRevision,
  calls: z.array(z.object({
    name: z.enum(NEWSLETTER_CONTENT_EDIT_CALLS),
    arguments: z.record(z.unknown()).describe('The call’s arguments.'),
  }).strict()).min(1).max(50).describe(`The changes, in order:\n${NEWSLETTER_CONTENT_EDIT_REFERENCE}`),
}).strict()

const ApplySource = z.enum(['template', 'campaign', 'design'])

export const clientsNewsletterContentTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_content_set', title: 'Write a newsletter email', effect: 'write',
    description: 'Replace a draft’s whole email with blocks without ids, as the blocks field describes, over the '
      + 'contentRevision from nessie_newsletter_campaign_get as baseRevision. A pictureId or stockId comes from '
      + 'nessie_newsletter_assets_list. To start from a template, campaign or design, use nessie_newsletter_content_apply.',
    inputSchema: ContentInput.shape,
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      const { campaignId, baseRevision, blocks, style } = ContentInput.parse(input)
      const campaign = await readNewsletterCampaign(context.prisma, scope, campaignId)
      if (campaign.status !== 'draft') throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft can be changed')
      const pictureIds = [...new Set(newsletterPictureIdsIn(blocks))]
      const pictures = await findNewsletterPictures(context.prisma, scope, pictureIds)
      const made = runNewsletterDesignerCall('email_set', { blocks, ...(style === undefined ? {} : { style }) }, {
        document: campaign.content, subject: campaign.subject, previewText: campaign.previewText,
      }, { pictureIds: new Set(pictures.keys()) })
      if (!made.ok) throw new NewsletterError('VALIDATION_ERROR', `Not written: ${made.reason}`)
      return writeNewsletterContent(context.prisma, scope, campaignId, { baseRevision, content: made.state.document })
    }),
  },
  {
    name: 'nessie_newsletter_content_apply', title: 'Apply a template, campaign or design to a newsletter', effect: 'write',
    description: 'Replace a draft’s whole email over `baseRevision`: `source: "template"` (`templateId`), '
      + '`source: "campaign"` (`fromCampaignId`), or `source: "design"` (ready-made design id/palette/fonts/pictures/language).',
    inputSchema: {
      source: ApplySource,
      campaignId: CampaignIdSchema,
      baseRevision: NewsletterContentWriteSchema.shape.baseRevision,
      templateId: z.string().uuid().optional().describe('For source template: from nessie_newsletter_templates_list.'),
      fromCampaignId: z.string().uuid().optional().describe('For source campaign: campaign id to copy.'),
      ...Object.fromEntries(Object.entries(NewsletterDesignRequestShape).map(([k, v]) => [k, v.optional()])),
    },
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      const source = ApplySource.parse(input.source)
      const campaignId = CampaignIdSchema.parse(input.campaignId)
      const baseRevision = NewsletterContentWriteSchema.shape.baseRevision.parse(input.baseRevision)
      if (source === 'template') {
        return startNewsletterContent(context.prisma, scope, campaignId, {
          baseRevision, start: { kind: 'template', templateId: z.string().uuid().parse(input.templateId) },
        })
      }
      if (source === 'campaign') {
        return startNewsletterContent(context.prisma, scope, campaignId, {
          baseRevision, start: { kind: 'campaign', campaignId: z.string().uuid().parse(input.fromCampaignId) },
        })
      }
      const { source: _s, campaignId: _c, baseRevision: _b, templateId: _t, fromCampaignId: _f, ...designArgs } = input
      const request = NewsletterDesignRequestSchema.parse(designArgs)
      const campaign = await readNewsletterCampaign(context.prisma, scope, campaignId)
      if (campaign.status !== 'draft') throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft can be changed')
      const { brand } = await readNewsletterSettings(context.prisma, scope)
      const made = await makeNewsletterDesignEmail(request, brand)
      if (!made.ok) return { code: 'VALIDATION_ERROR', error: `Not written: ${made.reason}.` }
      const written = await writeNewsletterContent(context.prisma, scope, campaignId,
        { baseRevision, content: made.email.document })
      const patch = designMetaPatch(campaign, made.email)
      const updated = Object.keys(patch).length > 0
        ? await updateCampaign(context.prisma, scope.actorContext, scope, campaignId, patch) : campaign
      return {
        contentRevision: written.contentRevision, choice: made.choice, design: made.design.id,
        previewText: updated.previewText, subject: updated.subject,
      }
    }),
  },
  {
    name: 'nessie_newsletter_content_edit', title: 'Edit a newsletter email', effect: 'write',
    description: 'Change a draft’s email a block at a time with the designer’s calls, in order, over the '
      + 'contentRevision from nessie_newsletter_campaign_get. Block ids are its designer view’s; settings are as '
      + 'nessie_newsletter_content_set’s blocks describe them. One refused call writes nothing and says which.',
    inputSchema: EditInput.shape,
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      const { baseRevision, calls, campaignId } = EditInput.parse(input)
      const edited = await editNewsletterContent(context.prisma, scope, campaignId, { baseRevision, calls })
      const updated = Object.keys(edited.meta).length > 0
        ? await updateCampaign(context.prisma, scope.actorContext, scope, campaignId, edited.meta)
        : edited.campaign
      return {
        contentRevision: edited.contentRevision, notes: edited.notes,
        previewText: updated.previewText, subject: updated.subject,
      }
    }),
  },
]
