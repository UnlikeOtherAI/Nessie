import {
  NewsletterAuthoredBlockSchema,
  NewsletterContentWriteSchema,
  runNewsletterDesignerCall,
  type NewsletterAuthoredBlock,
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

const ContentInput = z.object({
  campaignId: CampaignIdSchema,
  baseRevision: NewsletterContentWriteSchema.shape.baseRevision,
  blocks: z.array(NewsletterAuthoredBlockSchema),
  style: z.unknown().optional(),
}).strict()

const pictureIdsIn = (block: NewsletterAuthoredBlock): string[] => {
  switch (block.type) {
    case 'Section': return block.blocks.flatMap(pictureIdsIn)
    case 'Columns': return [...block.left, ...block.middle, ...block.right].flatMap(pictureIdsIn)
    case 'Picture': return block.pictureId ? [block.pictureId] : []
    default: return []
  }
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
    description: 'Replace a draft’s email using the contentRevision from nessie_newsletter_campaign_get as baseRevision. '
      + 'Use designer blocks without ids, markup in Text.text, Sections at the top level and Columns with '
      + 'equal, wideLeft, wideRight or thirds layout. Find the pictures folder with nessie_newsletter_settings_get, '
      + 'upload with nessie_doc_file_create, and get Picture.pictureId from nessie_newsletter_pictures_list.',
    inputSchema: ContentInput.shape,
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      const { campaignId, baseRevision, blocks, style } = ContentInput.parse(input)
      const campaign = await readNewsletterCampaign(context.prisma, scope, campaignId)
      if (campaign.status !== 'draft') throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft can be changed')
      const pictureIds = [...new Set(blocks.flatMap(pictureIdsIn))]
      const pictures = await findNewsletterPictures(context.prisma, scope, pictureIds)
      const made = runNewsletterDesignerCall('email_set', { blocks, ...(style === undefined ? {} : { style }) }, {
        document: campaign.content, subject: campaign.subject, previewText: campaign.previewText,
      }, { pictureIds: new Set(pictures.keys()) })
      if (!made.ok) throw new NewsletterError('VALIDATION_ERROR', `Not written: ${made.reason}`)
      return writeNewsletterContent(context.prisma, scope, campaignId, { baseRevision, content: made.state.document })
    }),
  },
]
