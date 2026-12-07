import { NEWSLETTER_CONTENT_EDIT_CALLS, NEWSLETTER_CONTENT_EDIT_REFERENCE } from '@nessie/runtime'
import {
  NEWSLETTER_DESIGNER_BLOCK_REFERENCE,
  NewsletterContentWriteSchema,
  runNewsletterDesignerCall,
} from '@nessie/schemas'
import {
  editNewsletterContent,
  findNewsletterPictures,
  listNewsletterPictures,
  newsletterPictureIdsIn,
  NewsletterError,
  readNewsletterCampaign,
  readNewsletterPicturesFolder,
  startNewsletterContent,
  writeNewsletterContent,
} from '@nessie/team-admin'
import { z } from 'zod'

import { updateCampaign } from '../../services/comms/newsletter/service.js'
import { requireReadableNewsletterFolder } from '../../services/comms/newsletter/pictures-access.js'
import type { McpToolDefinition } from '../tool-context.js'
import { CampaignIdSchema, withNewsletter } from './clients-newsletter-runtime.js'

/*
 * The blocks are declared as the designer's email_set declares them: objects
 * the block reference describes in words, every kind's settings once. Their
 * shape is checked by the designer's own call, which says what is wrong.
 */
const ContentInput = z.object({
  campaignId: CampaignIdSchema,
  baseRevision: NewsletterContentWriteSchema.shape.baseRevision,
  blocks: z.array(z.record(z.unknown())).describe(NEWSLETTER_DESIGNER_BLOCK_REFERENCE),
  style: z.record(z.unknown()).optional()
    .describe('fontFamily, headingFontFamily (Google Fonts families), accentColor, backgroundColor, cardColor, '
      + 'textColor (#rrggbb) and buttonShape (square|rounded|pill); name only what changes.'),
}).strict()

const StartInput = z.object({
  campaignId: CampaignIdSchema,
  baseRevision: NewsletterContentWriteSchema.shape.baseRevision,
  templateId: z.string().uuid().optional().describe('A saved template, from nessie_newsletter_templates_list.'),
  fromCampaignId: z.string().uuid().optional().describe('A campaign whose email to copy.'),
}).strict()

const EditInput = z.object({
  campaignId: CampaignIdSchema,
  baseRevision: NewsletterContentWriteSchema.shape.baseRevision,
  calls: z.array(z.object({
    name: z.enum(NEWSLETTER_CONTENT_EDIT_CALLS),
    arguments: z.record(z.unknown()).describe('The call’s arguments.'),
  }).strict()).min(1).max(50).describe(`The changes, in order:\n${NEWSLETTER_CONTENT_EDIT_REFERENCE}`),
}).strict()

export const clientsNewsletterContentTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_pictures_list', title: 'List newsletter pictures', effect: 'read',
    description: 'List the pictures in the newsletter’s Documents folder you may read, newest first, by name and '
      + 'picture id. To add one from Clients, open a draft in Newsletter and use the picture picker in its email editor. '
      + 'With documents_write and access to the folder, use nessie_doc_file_create with the picturesFolder spaceId '
      + 'and pageId (as parentPageId) from nessie_newsletter_settings_get.',
    inputSchema: {},
    run: (context) => withNewsletter(context, 'clients_read', async (scope) => {
      const folder = await readNewsletterPicturesFolder(context.prisma, scope)
      if (!folder) return { pictures: [] }
      const { knowledge, prisma } = context
      const { actorContext } = scope
      const policy = await context.checkPolicy(prisma, actorContext, 'knowledge_page', 'view')
      if (!policy.allowed) {
        return { code: 'POLICY_DENIED', error: `Knowledge base access denied: ${policy.reasonCode}` }
      }
      if (!knowledge) throw new NewsletterError('NEWSLETTER_PICTURES_FOLDER_NOT_FOUND', 'Folder not found')
      const viewer = await requireReadableNewsletterFolder(knowledge, actorContext, folder.spaceId)
      // The picker's own page summaries for this person, so a restricted version cannot leak its name.
      const listed = await knowledge.provider.listPageSummaries({
        disclosureViewer: knowledge.buildDisclosureViewer(viewer) ?? undefined,
        organizationId: scope.organizationId,
        spaceId: folder.spaceId,
      })
      return { pictures: (await listNewsletterPictures(prisma, scope, folder, listed))
        .map(({ id, name }) => ({ id, name })) }
    }),
  },
  {
    name: 'nessie_newsletter_content_set', title: 'Write a newsletter email', effect: 'write',
    description: 'Replace a draft’s whole email with blocks without ids, as the blocks field describes, over the '
      + 'contentRevision from nessie_newsletter_campaign_get as baseRevision. A pictureId comes from '
      + 'nessie_newsletter_pictures_list, a stockId from nessie_newsletter_stock_list. To start from a ready-made '
      + 'design, use nessie_newsletter_design_use.',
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
    name: 'nessie_newsletter_content_start', title: 'Start a newsletter email again', effect: 'write',
    description: 'Replace a draft’s whole email with a saved template’s or another campaign’s, as Write the email '
      + 'does, over the contentRevision from nessie_newsletter_campaign_get as baseRevision. Name templateId or '
      + 'fromCampaignId. The subject and preview text stay.',
    inputSchema: StartInput.shape,
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      const { baseRevision, campaignId, fromCampaignId, templateId } = StartInput.parse(input)
      if (Boolean(templateId) === Boolean(fromCampaignId)) {
        return { code: 'VALIDATION_ERROR', error: 'Name one starting point: templateId or fromCampaignId.' }
      }
      return startNewsletterContent(context.prisma, scope, campaignId, { baseRevision, start: templateId
        ? { kind: 'template', templateId } : { campaignId: fromCampaignId as string, kind: 'campaign' } })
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
      // The subject and preview text are the campaign's own fields, changed by its own route's update.
      const updated = Object.keys(edited.meta).length > 0
        ? await updateCampaign(context.prisma, scope.actorContext, scope, campaignId, edited.meta)
        : edited.campaign
      return { contentRevision: edited.contentRevision, notes: edited.notes,
        previewText: updated.previewText, subject: updated.subject }
    }),
  },
]
