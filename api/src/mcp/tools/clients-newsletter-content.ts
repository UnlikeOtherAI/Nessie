import {
  NEWSLETTER_DESIGNER_BLOCK_REFERENCE,
  NewsletterContentWriteSchema,
  runNewsletterDesignerCall,
} from '@nessie/schemas'
import {
  findNewsletterPictures,
  listNewsletterPictures,
  NewsletterError,
  readNewsletterCampaign,
  readNewsletterPicturesFolder,
  writeNewsletterContent,
} from '@nessie/team-admin'
import { Prisma } from '@prisma/client'
import { z } from 'zod'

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

const PictureIdSchema = z.string().uuid()

/** Every picture id the blocks name at any depth: a Picture's, a Hero's, a Gallery's or a Products grid's items. */
const pictureIdsIn = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(pictureIdsIn)
  if (!value || typeof value !== 'object') return []
  const block = value as Record<string, unknown>
  const own = PictureIdSchema.safeParse(block['pictureId']).success ? [block['pictureId'] as string] : []
  return [...own, ...Object.values(block).flatMap(pictureIdsIn)]
}

export const clientsNewsletterContentTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_pictures_list', title: 'List newsletter pictures', effect: 'read',
    description: 'List the pictures in the newsletter’s Documents folder by name and picture id.',
    inputSchema: {},
    run: (context) => withNewsletter(context, 'clients_read', async (scope) => {
      const [folder, pictures] = await context.prisma.$transaction(async (tx) => [
        await readNewsletterPicturesFolder(tx, scope), await listNewsletterPictures(tx, scope),
      ] as const, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
      if (!folder) return { pictures: [] }
      const { actorContext, knowledge, prisma } = context
      const policy = await context.checkPolicy(prisma, actorContext, 'knowledge_page', 'view')
      if (!policy.allowed) {
        return { code: 'POLICY_DENIED', error: `Knowledge base access denied: ${policy.reasonCode}` }
      }
      if (!knowledge) throw new NewsletterError('NEWSLETTER_PICTURES_FOLDER_NOT_FOUND', 'Folder not found')
      const viewer = await requireReadableNewsletterFolder(knowledge, actorContext, folder.spaceId)
      // Use the picker’s page summaries so a restricted version cannot leak its name.
      const pages = await knowledge.provider.listPageSummaries({
        disclosureViewer: knowledge.buildDisclosureViewer(viewer) ?? undefined,
        organizationId: scope.organizationId,
        spaceId: folder.spaceId,
      })
      const pictureIds = new Set(pictures.map(({ id }) => id))
      return { pictures: pages.filter(page => page.parentPageId === folder.pageId
        && page.kind === 'file' && page.latestVersion && pictureIds.has(page.id))
        .map(({ id, title }) => ({ id, name: title })) }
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
      const pictureIds = [...new Set(pictureIdsIn(blocks))]
      const pictures = await findNewsletterPictures(context.prisma, scope, pictureIds)
      const made = runNewsletterDesignerCall('email_set', { blocks, ...(style === undefined ? {} : { style }) }, {
        document: campaign.content, subject: campaign.subject, previewText: campaign.previewText,
      }, { pictureIds: new Set(pictures.keys()) })
      if (!made.ok) throw new NewsletterError('VALIDATION_ERROR', `Not written: ${made.reason}`)
      return writeNewsletterContent(context.prisma, scope, campaignId, { baseRevision, content: made.state.document })
    }),
  },
]
