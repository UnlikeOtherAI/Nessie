import {
  NewsletterDesignRequestSchema,
  NewsletterDesignRequestShape,
  NewsletterDesignSearchSchema,
  NewsletterDesignSearchShape,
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
  newsletterDesignerView,
  newsletterStockId,
  newsletterStockPath,
} from '@nessie/schemas'
import {
  NewsletterError, listNewsletterPictures, readNewsletterPicturesFolder, readNewsletterSettings,
} from '@nessie/team-admin'
import { z } from 'zod'

import { requireReadableNewsletterFolder } from '../../services/comms/newsletter/pictures-access.js'
import type { McpToolDefinition } from '../tool-context.js'
import { withNewsletter } from './clients-newsletter-runtime.js'

const AssetKind = z.enum(['pictures', 'stock', 'designs'])

export const clientsNewsletterDesignTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_newsletter_assets_list', title: 'List newsletter pictures, stock photos or designs', effect: 'read',
    description: 'Browse newsletter assets (`kind`: pictures for the team’s newsletter Documents folder, stock for '
      + 'built-in stock trades/places, or designs for ready-made newsletter designs with optional category/query/language).',
    inputSchema: {
      kind: AssetKind,
      ...NewsletterDesignSearchShape,
    },
    run: (context, input) => withNewsletter(context, 'clients_read', async (scope) => {
      const kind = AssetKind.parse(input.kind)
      if (kind === 'pictures') {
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
        const listed = await knowledge.provider.listPageSummaries({
          disclosureViewer: knowledge.buildDisclosureViewer(viewer) ?? undefined,
          organizationId: scope.organizationId,
          spaceId: folder.spaceId,
        })
        const pictures = await listNewsletterPictures(prisma, scope, folder, listed)
        return { pictures: pictures.map(({ id, name }) => ({ id, name })) }
      }
      if (kind === 'stock') {
        const origin = context.clients?.newsletter?.adminOrigin() ?? ''
        return {
          industries: NEWSLETTER_STOCK_INDUSTRIES,
          places: NEWSLETTER_STOCK_SLOT_IDS.map((id) => ({ id, ...NEWSLETTER_STOCK_SLOTS[id] })),
          example: {
            stockId: newsletterStockId('food', 'hero-1'),
            url: `${origin}${newsletterStockPath(newsletterStockId('food', 'hero-1'))}`,
          },
        }
      }
      const { category, language = 'en-GB', query = '' } = NewsletterDesignSearchSchema.parse({
        category: input.category, language: input.language, query: input.query,
      })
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
      const request = NewsletterDesignRequestSchema.parse(input)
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
        email: newsletterDesignerView({
          document: made.email.document, previewText: made.email.previewText, subject: made.email.subject,
        }),
      }
    }),
  },
]
