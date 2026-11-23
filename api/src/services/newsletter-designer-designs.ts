import {
  NewsletterDesignRequestSchema,
  NewsletterDesignSearchSchema,
  designMetaPatch,
  loadNewsletterDesignListings,
  makeNewsletterDesignEmail,
  newsletterDesignMatches,
} from '@nessie/newsletter-designs'
import {
  NEWSLETTER_DESIGN_CATEGORIES,
  NEWSLETTER_STOCK_INDUSTRIES,
  UiLanguageSchema,
  applyNewsletterDesignerOperation,
  type NewsletterBrand,
  type NewsletterDesignerOperation,
  type NewsletterDesignerState,
  type UiLanguage,
} from '@nessie/schemas'

/**
 * The design store beside the canvas (docs/standards/newsletter.md → "The
 * newsletter designer"): two tools more for the designer, so "start me from
 * the invitation in green" is done as the store's Use this design does it —
 * the design's email made with the team's brand, then its subject and preview
 * text where the email has none. The email is replaced on this request's copy
 * first, by the function the canvas uses, so the model is told whether it
 * could be.
 */

const LANGUAGE = {
  type: 'string', enum: [...UiLanguageSchema.options],
  description: 'The language the person writes in; left out, the one they read Nessie in.',
}

export const NEWSLETTER_DESIGNER_DESIGN_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'email_list_designs',
      description: 'List Nessie\'s ready-made designs: id, kind, name, summary and colour schemes. Narrow by kind or '
        + 'by words in any language.',
      parameters: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: [...NEWSLETTER_DESIGN_CATEGORIES] },
          query: { type: 'string' },
          language: LANGUAGE,
        },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'email_use_design',
      description: 'Replace the whole email with a design from email_list_designs, in one of its colour schemes and '
        + 'font pairs, with the team\'s pictures and pages.',
      parameters: {
        type: 'object',
        properties: {
          designId: { type: 'string' },
          palette: { type: 'string', description: 'A colour scheme id the list shows; left out, the first.' },
          fonts: { type: 'integer', minimum: 0, description: 'A font pair\'s index; left out, 0.' },
          pictures: { type: 'string', enum: [...NEWSLETTER_STOCK_INDUSTRIES, 'own', 'each'],
            description: 'A trade\'s stock pictures, the team\'s own, or each design\'s own mix.' },
          language: LANGUAGE,
        },
        required: ['designId'],
      },
    },
  },
]

export type NewsletterDesignerDesignAnswer =
  | { ok: false; reason: string }
  | { ok: true; note: string; operations: NewsletterDesignerOperation[]; state: NewsletterDesignerState }

const fail = (reason: string): NewsletterDesignerDesignAnswer => ({ ok: false, reason })

/** One of the two calls, or null for a call that is none of theirs. */
export const runNewsletterDesignerDesignCall = async (
  name: string,
  args: unknown,
  state: NewsletterDesignerState,
  brand: NewsletterBrand,
  /** The language the person reads the admin in, when the request says: a design's words default to it. */
  readerLanguage: UiLanguage = 'en-GB',
): Promise<NewsletterDesignerDesignAnswer | null> => {
  if (name === 'email_list_designs') {
    const parsed = NewsletterDesignSearchSchema.safeParse(args)
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'The search is not valid.')
    const { category, language = readerLanguage, query = '' } = parsed.data
    const shown = (await loadNewsletterDesignListings())
      .filter((entry) => (!category || entry.category === category) && newsletterDesignMatches(entry, query))
    const lines = shown.map((entry) => `- ${entry.id} (${entry.category}): ${entry.copy[language].name}. `
      + `${entry.copy[language].summary} Schemes: ${entry.palettes.map((palette) => palette.id).join(', ')}. `
      + `Fonts: ${entry.fonts.map((pair, index) => `${index} ${pair.heading}/${pair.body}`).join('; ')}.`)
    return { note: lines.length > 0 ? lines.join('\n') : 'No design matches; try other words.', ok: true,
      operations: [], state }
  }
  if (name !== 'email_use_design') return null
  const parsed = NewsletterDesignRequestSchema.safeParse(args)
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'The request is not valid.')
  const request = { ...parsed.data, language: parsed.data.language ?? readerLanguage }
  const made = await makeNewsletterDesignEmail(request, brand)
  if (!made.ok) return fail(made.reason)
  const operations: NewsletterDesignerOperation[] = [
    { op: 'set', content: made.email.document.content, style: made.email.document.root.props },
  ]
  const meta = designMetaPatch(state, made.email)
  if (Object.keys(meta).length > 0) operations.push({ op: 'meta', ...meta })
  let next = state
  for (const operation of operations) {
    const applied = applyNewsletterDesignerOperation(next, operation)
    if (!applied.ok) return fail(applied.reason)
    next = applied.state
  }
  return {
    note: `The email is now ${made.design.id} in ${made.choice.palette}, font pair ${made.choice.fonts}, `
      + `${made.choice.pictures} pictures. Its blocks: `
      + `${made.email.document.content.map((block) => `${block.props.id} (${block.type})`).join(', ')}.`,
    ok: true, operations, state: next,
  }
}
