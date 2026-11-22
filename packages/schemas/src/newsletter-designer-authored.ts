import { z } from 'zod'

import { isNewsletterLinkAddress } from './newsletter-designer-markup.js'
import {
  NEWSLETTER_ALIGNS,
  NEWSLETTER_BUTTON_LOOKS,
  NEWSLETTER_BUTTON_SHAPES,
  NEWSLETTER_BUTTON_WIDTHS,
  NEWSLETTER_COLUMN_LAYOUTS,
  NEWSLETTER_DEFAULT_BAND,
  NEWSLETTER_DIVIDER_WIDTHS,
  NEWSLETTER_EMAIL_LIMITS,
  NEWSLETTER_HEADING_LEVELS,
  NEWSLETTER_PADDINGS,
  NEWSLETTER_PHONE_COLUMNS,
  NEWSLETTER_PICTURE_CORNERS,
  NEWSLETTER_PICTURE_WIDTHS,
  NEWSLETTER_SECTION_SHAPES,
  NEWSLETTER_SIZES,
  NEWSLETTER_SOCIAL_NETWORKS,
  NEWSLETTER_SOCIAL_SHAPES,
  NEWSLETTER_SOCIAL_TONES,
  NEWSLETTER_VALIGNS,
  NewsletterEmailStyleSchema,
  type NewsletterBlockType,
} from './newsletter-email.js'
import { isNewsletterStockId } from './newsletter-stock.js'

/**
 * A block as a model — or a template — writes it (docs/standards/newsletter.md
 * → "Agents"): its kind and its settings, no id, a Text block's words as
 * markup. `newsletter-designer.ts` turns one into the block the email stores.
 */

export const AlignSchema = z.enum(NEWSLETTER_ALIGNS)
const SizeSchema = z.enum(NEWSLETTER_SIZES)
export const NEWSLETTER_DESIGNER_LINK_RULE = 'A link starts with https://, http://, mailto: or tel:.'
const LINK_RULE = NEWSLETTER_DESIGNER_LINK_RULE
const LinkSchema = z.string().trim().max(NEWSLETTER_EMAIL_LIMITS.urlCharacters)
  .refine((value) => value === '' || isNewsletterLinkAddress(value), LINK_RULE)

export const ColorSchema = NewsletterEmailStyleSchema.shape.backgroundColor
/** A colour of the block's own; left out, the block takes the one that fits where it sits. */
const OwnColor = ColorSchema.optional()

/** Each kind's own settings, as a model writes them. The canvas's defaults are the defaults here. */
const AUTHORED = {
  Logo: { align: AlignSchema.default('left'), size: SizeSchema.default('md') },
  Heading: {
    text: z.string().max(NEWSLETTER_EMAIL_LIMITS.headingCharacters),
    level: z.enum(NEWSLETTER_HEADING_LEVELS).default('h1'),
    align: AlignSchema.default('left'),
    color: OwnColor,
  },
  // Markup is shorter than the rich text it becomes; the stored limit is checked on the email.
  Text: {
    text: z.string().max(NEWSLETTER_EMAIL_LIMITS.textCharacters),
    align: AlignSchema.default('left'),
    size: SizeSchema.optional(),
    color: OwnColor,
  },
  Picture: {
    pictureId: z.string().uuid().nullable().default(null),
    stockId: z.string().refine(isNewsletterStockId, 'Not one of the stock pictures.').optional(),
    alt: z.string().max(NEWSLETTER_EMAIL_LIMITS.pictureAltCharacters).default(''),
    link: LinkSchema.default(''),
    width: z.enum(NEWSLETTER_PICTURE_WIDTHS).default('full'),
    align: AlignSchema.default('center'),
    corners: z.enum(NEWSLETTER_PICTURE_CORNERS).optional(),
  },
  Button: {
    label: z.string().max(NEWSLETTER_EMAIL_LIMITS.buttonLabelCharacters),
    url: LinkSchema.default(''),
    align: AlignSchema.default('center'),
    color: OwnColor,
    look: z.enum(NEWSLETTER_BUTTON_LOOKS).optional(),
    size: SizeSchema.optional(),
    width: z.enum(NEWSLETTER_BUTTON_WIDTHS).optional(),
  },
  Social: {
    links: z.array(z.object({ network: z.enum(NEWSLETTER_SOCIAL_NETWORKS), url: LinkSchema.default('') }).strict())
      .min(1).max(NEWSLETTER_EMAIL_LIMITS.socialLinks),
    align: AlignSchema.default('center'),
    tone: z.enum(NEWSLETTER_SOCIAL_TONES).optional(),
    iconShape: z.enum(NEWSLETTER_SOCIAL_SHAPES).optional(),
    size: SizeSchema.optional(),
  },
  Divider: {
    color: OwnColor,
    thickness: SizeSchema.optional(),
    width: z.enum(NEWSLETTER_DIVIDER_WIDTHS).optional(),
    align: AlignSchema.optional(),
  },
  Spacer: { height: SizeSchema.default('md') },
} as const

export const AuthoredLeafSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Logo'), ...AUTHORED.Logo }).strict(),
  z.object({ type: z.literal('Heading'), ...AUTHORED.Heading }).strict(),
  z.object({ type: z.literal('Text'), ...AUTHORED.Text }).strict(),
  z.object({ type: z.literal('Picture'), ...AUTHORED.Picture }).strict(),
  z.object({ type: z.literal('Button'), ...AUTHORED.Button }).strict(),
  z.object({ type: z.literal('Social'), ...AUTHORED.Social }).strict(),
  z.object({ type: z.literal('Divider'), ...AUTHORED.Divider }).strict(),
  z.object({ type: z.literal('Spacer'), ...AUTHORED.Spacer }).strict(),
])
export type AuthoredLeaf = z.infer<typeof AuthoredLeafSchema>

/** A Columns block's own settings, beside what its columns hold. */
const COLUMNS_SETTINGS = {
  valign: z.enum(NEWSLETTER_VALIGNS).optional(),
  phone: z.enum(NEWSLETTER_PHONE_COLUMNS).optional(),
  cellBackground: OwnColor,
  cellBorder: OwnColor,
}

export const AuthoredColumnsSchema = z.object({
  type: z.literal('Columns'),
  layout: z.enum(NEWSLETTER_COLUMN_LAYOUTS).default('equal'),
  ...COLUMNS_SETTINGS,
  left: z.array(AuthoredLeafSchema).default([]),
  middle: z.array(AuthoredLeafSchema).default([]),
  middleRight: z.array(AuthoredLeafSchema).default([]),
  right: z.array(AuthoredLeafSchema).default([]),
}).strict()
export type AuthoredColumns = z.infer<typeof AuthoredColumnsSchema>

const BandSchema = ColorSchema

/** A Section's own settings, beside what it holds. */
const SECTION_SETTINGS = {
  shape: z.enum(NEWSLETTER_SECTION_SHAPES).optional(),
  padding: z.enum(NEWSLETTER_PADDINGS).optional(),
  border: OwnColor,
}

const AuthoredSectionSchema = z.object({
  type: z.literal('Section'),
  background: BandSchema.default(NEWSLETTER_DEFAULT_BAND),
  ...SECTION_SETTINGS,
  blocks: z.array(z.union([AuthoredLeafSchema, AuthoredColumnsSchema])).default([]),
}).strict()

/** A block as the designer writes it: no id, and a Text block's words as markup. */
export const NewsletterAuthoredBlockSchema = z.union([AuthoredLeafSchema, AuthoredColumnsSchema, AuthoredSectionSchema])
export type NewsletterAuthoredBlock = z.infer<typeof NewsletterAuthoredBlockSchema>
/** The same block before its defaults are filled in: what a template's author types. */
export type NewsletterAuthoredBlockInput = z.input<typeof NewsletterAuthoredBlockSchema>

/**
 * A setting as a change names it: left out when it stays, and `null` — for one
 * that is optional on the block — when it goes back to being nobody's choice.
 */
const changeable = (field: z.ZodTypeAny): z.ZodTypeAny =>
  (field instanceof z.ZodDefault ? field.removeDefault().optional()
    : field instanceof z.ZodOptional ? field.unwrap().nullable().optional() : field.optional())

const changesShape = (shape: Record<string, z.ZodTypeAny>): z.AnyZodObject =>
  z.object(Object.fromEntries(Object.entries(shape).map(([key, field]) => [key, changeable(field)]))).strict()

/** What a change to a block of each kind may name; what a block holds is changed block by block. */
export const CHANGES = {
  ...Object.fromEntries(Object.entries(AUTHORED).map(([type, shape]) => [type, changesShape(shape)])),
  Columns: changesShape({ layout: z.enum(NEWSLETTER_COLUMN_LAYOUTS).default('equal'), ...COLUMNS_SETTINGS }),
  Section: changesShape({ background: BandSchema.default(NEWSLETTER_DEFAULT_BAND), ...SECTION_SETTINGS }),
} as Record<NewsletterBlockType, z.AnyZodObject>

const FontNameSchema = z.string().trim().min(1).max(100)

/** The style a call may name; an optional setting named `null` goes back to its default. */
export const StyleArgsSchema = z.object({
  fontFamily: FontNameSchema.optional(),
  headingFontFamily: FontNameSchema.nullable().optional(),
  accentColor: ColorSchema.optional(),
  backgroundColor: ColorSchema.optional(),
  cardColor: ColorSchema.nullable().optional(),
  textColor: ColorSchema.optional(),
  buttonShape: z.enum(NEWSLETTER_BUTTON_SHAPES).nullable().optional(),
}).strict()
