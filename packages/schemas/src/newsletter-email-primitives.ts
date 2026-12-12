import { z } from 'zod'

import { NEWSLETTER_ALIGNS, NEWSLETTER_SIZES, type NewsletterBlockType } from './newsletter-email-vocabulary.js'
import { isNewsletterStockId } from './newsletter-stock.js'

/**
 * The pieces every block's own shape is made of (`newsletter-email.ts`,
 * `newsletter-email-elements.ts`): a colour, a link, a picture, and the frame
 * that makes a kind and its settings a block.
 */

/** What one email may hold; a document past these is refused, never trimmed. */
export const NEWSLETTER_EMAIL_LIMITS = {
  blocks: 200,
  buttonLabelCharacters: 120,
  headingCharacters: 300,
  pictureAltCharacters: 300,
  socialLinks: 12,
  /** The rich text of one Text block, markup included. */
  textCharacters: 20_000,
  urlCharacters: 2_000,
} as const

export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A colour is six hex digits after a #.')

/**
 * A setting nobody has chosen is left out, and the email is drawn as it was
 * before the setting existed: every stored email stays valid and looks the same.
 */
export const OwnColorSchema = HexColorSchema.optional()

/** A link a block opens: empty until it is filled in, else a web, mail or phone address. */
export const LinkSchema = z.string().trim().max(NEWSLETTER_EMAIL_LIMITS.urlCharacters).refine(
  (value) => value === '' || /^(https?:\/\/|mailto:|tel:)\S+$/i.test(value),
  'A link starts with https://, http://, mailto: or tel:.',
)

export const BlockIdSchema = z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/)
export const AlignSchema = z.enum(NEWSLETTER_ALIGNS)
export const SizeSchema = z.enum(NEWSLETTER_SIZES)

/**
 * A picture a block shows: one of the team's, by its Documents page id, or —
 * while that names none — one of Nessie's own stock pictures.
 */
export const PictureRefShape = {
  pictureId: z.string().uuid().nullable(),
  stockId: z.string().refine(isNewsletterStockId, 'Not one of the stock pictures.').optional(),
}
export type NewsletterPictureRef = { pictureId: string | null; stockId?: string | undefined }

export const newsletterBlockSchema = <Type extends NewsletterBlockType, Props extends z.ZodRawShape>(
  type: Type,
  props: Props,
) => z.object({ props: z.object({ id: BlockIdSchema, ...props }), type: z.literal(type) })
