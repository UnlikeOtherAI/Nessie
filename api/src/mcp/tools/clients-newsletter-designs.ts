import {
  NewsletterDesignRequestSchema,
  NewsletterDesignRequestShape,
  NewsletterDesignSearchSchema,
  NewsletterDesignSearchShape,
  designMetaPatch,
  loadNewsletterDesignListings,
  makeNewsletterDesignEmail,
  newsletterDesignListing,
  newsletterDesignMatches,
} from '@nessie/newsletter-designs'
import {
  NEWSLETTER_DESIGN_CATEGORIES,
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOT_IDS,
  NEWSLETTER_STOCK_SLOTS,
  NewsletterContentWriteSchema,
  newsletterDesignerView,
  newsletterStockId,
  newsletterStockPath,
} from '@nessie/schemas'
import {
  NewsletterError, readNewsletterCampaign, readNewsletterSettings, writeNewsletterContent,
} from '@nessie/team-admin'
import { z } from 'zod'

import { updateCampaign } from '../../services/comms/newsletter/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import { CampaignIdSchema, withNewsletter } from './clients-newsletter-runtime.js'

/*
 * The design store over MCP (docs/standards/newsletter.md → "Designs"): the
 * designs Nessie ships, what one becomes with the team's brand, and starting
 * a draft's email from one as New campaign and Write the email do — the
 * email written over the revision read, then the design's subject and
 * preview text where the campaign has none.
 */

const GetInput = NewsletterDesignRequestSchema
const UseInput = NewsletterDesignRequestSchema.extend({
  campaignId: CampaignIdSchema,
  baseRevision: NewsletterContentWriteSchema.shape.baseRevision,
})

export const clientsNewsletterDesignTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_design_list', title: 'List newsletter designs', effect: 'read',
    description: 'List Nessie’s ready-made newsletter designs: id, kind, name and summary, colour scheme ids, '
      + 'font pairs, the trades it suits and its picture places. Narrow by kind or by words in any language.',
    inputSchema: NewsletterDesignSearchShape,
    run: (context, input) => withNewsletter(context, 'clients_read', async () => {
      const { category, language = 'en-GB', query = '' } = NewsletterDesignSearchSchema.parse(input)
      const listings = await loadNewsletterDesignListings()
      const shown = listings.filter((entry) => (!category || entry.category === category)
        && newsletterDesignMatches(entry, query))
      return {
        categories: NEWSLETTER_DESIGN_CATEGORIES,
        designs: shown.map((entry) => ({
          id: entry.id, category: entry.category, name: entry.copy[language].name,
          summary: entry.copy[language].summary, palettes: entry.palettes.map((palette) => palette.id),
          fonts: entry.fonts.map((pair, index) => ({ index, ...pair })), industries: entry.industries,
          places: entry.slots,
        })),
        total: listings.length,
      }
    }),
  },
  {
    name: 'nessie_newsletter_design_get', title: 'Read a newsletter design', effect: 'read',
    description: 'Read one design with the team’s brand: its colour schemes, font pairs and picture places, and '
      + 'the email it becomes for the scheme, fonts, pictures and language named, as designer blocks.',
    inputSchema: NewsletterDesignRequestShape,
    run: (context, input) => withNewsletter(context, 'clients_read', async (scope) => {
      const request = GetInput.parse(input)
      const { brand } = await readNewsletterSettings(context.prisma, scope)
      const made = await makeNewsletterDesignEmail(request, brand)
      if (!made.ok) return { code: 'VALIDATION_ERROR', error: `Not read: ${made.reason}.` }
      const listing = newsletterDesignListing(made.design)
      const language = request.language ?? 'en-GB'
      return {
        id: listing.id, category: listing.category, name: listing.copy[language].name,
        summary: listing.copy[language].summary, industries: listing.industries, places: listing.slots,
        palettes: made.design.palettes, fonts: listing.fonts.map((pair, index) => ({ index, ...pair })),
        choice: made.choice,
        email: newsletterDesignerView({ document: made.email.document, previewText: made.email.previewText,
          subject: made.email.subject }),
      }
    }),
  },
  {
    name: 'nessie_newsletter_design_use', title: 'Start a newsletter email from a design', effect: 'write',
    description: 'Replace a draft’s email with a design, as the store’s Use this design does, over the '
      + 'contentRevision from nessie_newsletter_campaign_get as baseRevision. The design’s subject and preview '
      + 'text fill the campaign’s where it has none.',
    inputSchema: UseInput.shape,
    run: (context, input) => withNewsletter(context, 'clients_write', async (scope) => {
      const { baseRevision, campaignId, ...request } = UseInput.parse(input)
      const campaign = await readNewsletterCampaign(context.prisma, scope, campaignId)
      if (campaign.status !== 'draft') throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft can be changed')
      const { brand } = await readNewsletterSettings(context.prisma, scope)
      const made = await makeNewsletterDesignEmail(request, brand)
      if (!made.ok) return { code: 'VALIDATION_ERROR', error: `Not written: ${made.reason}.` }
      const written = await writeNewsletterContent(context.prisma, scope, campaignId,
        { baseRevision, content: made.email.document })
      const patch = designMetaPatch(campaign, made.email)
      const updated = Object.keys(patch).length > 0
        ? await updateCampaign(context.prisma, context.actorContext, scope, campaignId, patch) : campaign
      return { contentRevision: written.contentRevision, choice: made.choice, design: made.design.id,
        previewText: updated.previewText, subject: updated.subject }
    }),
  },
  {
    name: 'nessie_newsletter_stock_list', title: 'List newsletter stock pictures', effect: 'read',
    description: 'List the trades and picture places of Nessie’s stock pictures. A Picture block’s stockId is '
      + '"<trade>/<place>", for example food/hero-1.',
    inputSchema: {},
    run: (context, input) => withNewsletter(context, 'clients_read', async () => {
      z.object({}).strict().parse(input)
      const origin = context.clients?.newsletter?.adminOrigin() ?? ''
      return {
        industries: NEWSLETTER_STOCK_INDUSTRIES,
        places: NEWSLETTER_STOCK_SLOT_IDS.map((id) => ({ id, ...NEWSLETTER_STOCK_SLOTS[id] })),
        example: { stockId: newsletterStockId('food', 'hero-1'),
          url: `${origin}${newsletterStockPath(newsletterStockId('food', 'hero-1'))}` },
      }
    }),
  },
]
