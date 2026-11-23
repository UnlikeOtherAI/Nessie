import {
  NEWSLETTER_DESIGN_CATEGORIES,
  NEWSLETTER_STOCK_INDUSTRIES,
  UiLanguageSchema,
  type NewsletterBrand,
  type NewsletterDesign,
  type NewsletterDesignEmail,
} from '@nessie/schemas'
import { z } from 'zod'

import { designChoiceFor, designEmail, type DesignChoice } from './choice.js'
import { loadNewsletterDesign } from './designs.js'

/**
 * A design asked for by an agent rather than pressed in the store: the
 * paired MCP tools, the agents' builtins and the designer chat take these
 * words and make the email the store's Use this design makes.
 */

export const NewsletterDesignPicturesSchema = z.union([
  z.enum(NEWSLETTER_STOCK_INDUSTRIES), z.literal('each'), z.literal('own'),
]).describe('Whose pictures fill the design: a trade (one of the stock industries), "own" for the team\'s own '
  + 'pictures from its brand, or "each" for every design\'s own mix. Left out, the team\'s trade, else "each".')

export const NewsletterDesignRequestShape = {
  designId: z.string().min(1).max(80).describe('A design id from the design list.'),
  palette: z.string().min(1).max(80).optional().describe('A colour scheme\'s id; left out, the first.'),
  fonts: z.number().int().min(0).max(20).optional().describe('A font pair\'s index; left out, 0.'),
  pictures: NewsletterDesignPicturesSchema.optional(),
  language: UiLanguageSchema.optional()
    .describe('The language the email is written in: pass the one the person writes to you in; left out, en-GB.'),
}
export const NewsletterDesignRequestSchema = z.object(NewsletterDesignRequestShape).strict()
export type NewsletterDesignRequest = z.infer<typeof NewsletterDesignRequestSchema>

export const NewsletterDesignSearchShape = {
  category: z.enum(NEWSLETTER_DESIGN_CATEGORIES).optional().describe('Only designs of this kind.'),
  query: z.string().max(200).optional()
    .describe('Words of a design\'s name or summary, in any language; small typing slips are forgiven.'),
  language: UiLanguageSchema.optional()
    .describe('The language names and summaries are shown in: pass the one the person writes in; left out, en-GB.'),
}
export const NewsletterDesignSearchSchema = z.object(NewsletterDesignSearchShape).strict()

export type NewsletterDesignMade = { choice: DesignChoice; design: NewsletterDesign; email: NewsletterDesignEmail }

/** The email a request makes of the team's brand, or why it makes none: a design or a choice that is not there. */
export const makeNewsletterDesignEmail = async (
  request: NewsletterDesignRequest,
  brand: NewsletterBrand,
): Promise<({ ok: true } & NewsletterDesignMade) | { ok: false; reason: string }> => {
  const design = await loadNewsletterDesign(request.designId)
  if (!design) return { ok: false, reason: `there is no design "${request.designId}"; list the designs to find its id` }
  const chosen = designChoiceFor(design, request, brand)
  if (!chosen.ok) return chosen
  const email = designEmail(design, chosen.choice, brand, request.language ?? 'en-GB')
  return { choice: chosen.choice, design, email, ok: true }
}
