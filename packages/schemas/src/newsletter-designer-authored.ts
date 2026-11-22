import { z } from 'zod'

import { isNewsletterLinkAddress } from './newsletter-designer-markup.js'
import {
  NEWSLETTER_ALIGNS,
  NEWSLETTER_BUTTON_LOOKS,
  NEWSLETTER_BUTTON_SHAPES,
  NEWSLETTER_BUTTON_WIDTHS,
  NEWSLETTER_CARD_RADII,
  NEWSLETTER_COLUMN_LAYOUTS,
  NEWSLETTER_DEFAULT_BAND,
  NEWSLETTER_DIVIDER_WIDTHS,
  NEWSLETTER_ELEMENT_SHAPES,
  NEWSLETTER_ELEMENT_TYPES,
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
  type NewsletterElementType,
} from './newsletter-email.js'
import { isNewsletterStockId } from './newsletter-stock.js'

/**
 * A block as a model — or a design — writes it (docs/standards/newsletter.md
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

/** The first blocks' own settings, as a model writes them. The canvas's defaults are the defaults here. */
const BASIC = {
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

/** What an element's setting is when its writer leaves it out; a setting not here and not words must be written. */
const ELEMENT_DEFAULTS: Partial<Record<NewsletterElementType, Record<string, unknown>>> = {
  Badge: { align: 'left' },
  Coupon: { align: 'center' },
  Feature: { align: 'left', layout: 'side' },
  Gallery: { layout: 'row' },
  Hero: { align: 'center', height: 'md', shade: 'dark' },
  Menu: { align: 'center' },
  Person: { align: 'left', layout: 'side' },
  Price: { align: 'left' },
  Product: { layout: 'stacked' },
  Products: { perRow: 2 },
  Quote: { align: 'left' },
  Rating: { align: 'center', stars: 5 },
  Stat: { align: 'center' },
  Steps: { marker: 'number' },
}

const isWords = (field: z.ZodTypeAny): boolean =>
  field instanceof z.ZodString || (field instanceof z.ZodEffects && field.innerType() instanceof z.ZodString)

/** A stored setting as a writer may leave it: words default to none, a picture to none chosen, a list's items likewise. */
const lenient = (field: z.ZodTypeAny): z.ZodTypeAny => {
  if (isWords(field)) return field.default('')
  if (field instanceof z.ZodNullable) return field.default(null)
  if (field instanceof z.ZodArray && field.element instanceof z.ZodObject) {
    const items = z.array(z.object(lenientShape(field.element.shape as z.ZodRawShape)).strict())
    return field._def.maxLength ? items.max(field._def.maxLength.value) : items
  }
  return field
}
const lenientShape = (shape: z.ZodRawShape, defaults: Record<string, unknown> = {}): z.ZodRawShape =>
  Object.fromEntries(Object.entries(shape).map(([key, field]) =>
    [key, Object.hasOwn(defaults, key) ? field.default(defaults[key]) : lenient(field)]))

const ELEMENTS = Object.fromEntries(NEWSLETTER_ELEMENT_TYPES.map((type) =>
  [type, lenientShape(NEWSLETTER_ELEMENT_SHAPES[type], ELEMENT_DEFAULTS[type])])) as Record<NewsletterElementType, z.ZodRawShape>

const leaf = <Type extends string>(type: Type, shape: z.ZodRawShape) => z.object({ type: z.literal(type), ...shape }).strict()

const BASIC_TYPES = Object.keys(BASIC) as Array<keyof typeof BASIC>

export const AuthoredLeafSchema = z.union([
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('Logo'), ...BASIC.Logo }).strict(),
    z.object({ type: z.literal('Heading'), ...BASIC.Heading }).strict(),
    z.object({ type: z.literal('Text'), ...BASIC.Text }).strict(),
    z.object({ type: z.literal('Picture'), ...BASIC.Picture }).strict(),
    z.object({ type: z.literal('Button'), ...BASIC.Button }).strict(),
    z.object({ type: z.literal('Social'), ...BASIC.Social }).strict(),
    z.object({ type: z.literal('Divider'), ...BASIC.Divider }).strict(),
    z.object({ type: z.literal('Spacer'), ...BASIC.Spacer }).strict(),
  ]),
  // An element is written with its stored settings; its kind picks the shape.
  z.object({ type: z.enum(NEWSLETTER_ELEMENT_TYPES) }).passthrough().transform((value, context) => {
    const parsed = leaf(value.type, ELEMENTS[value.type]).safeParse(value)
    if (parsed.success) return parsed.data as { type: NewsletterElementType } & Record<string, unknown>
    for (const issue of parsed.error.issues) context.addIssue(issue)
    return z.NEVER
  }),
])
export type AuthoredLeaf = z.infer<typeof AuthoredLeafSchema>

/** A Card's own settings, beside what it holds. */
const CARD_SETTINGS = {
  background: OwnColor,
  border: OwnColor,
  padding: z.enum(NEWSLETTER_PADDINGS).optional(),
  radius: z.enum(NEWSLETTER_CARD_RADII).optional(),
}

export const AuthoredCardSchema = z.object({
  type: z.literal('Card'),
  ...CARD_SETTINGS,
  blocks: z.array(AuthoredLeafSchema).default([]),
}).strict()
export type AuthoredCard = z.infer<typeof AuthoredCardSchema>

const AuthoredColumnChildSchema = z.union([AuthoredCardSchema, AuthoredLeafSchema])

/** A Columns block's own settings, beside what its columns hold. */
const COLUMNS_SETTINGS = {
  valign: z.enum(NEWSLETTER_VALIGNS).optional(),
  phone: z.enum(NEWSLETTER_PHONE_COLUMNS).optional(),
  flip: z.boolean().optional(),
  cellBackground: OwnColor,
  cellBorder: OwnColor,
}

export const AuthoredColumnsSchema = z.object({
  type: z.literal('Columns'),
  layout: z.enum(NEWSLETTER_COLUMN_LAYOUTS).default('equal'),
  ...COLUMNS_SETTINGS,
  left: z.array(AuthoredColumnChildSchema).default([]),
  middle: z.array(AuthoredColumnChildSchema).default([]),
  middleRight: z.array(AuthoredColumnChildSchema).default([]),
  right: z.array(AuthoredColumnChildSchema).default([]),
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
  blocks: z.array(z.union([AuthoredCardSchema, AuthoredColumnsSchema, AuthoredLeafSchema])).default([]),
}).strict()

/** A block as the designer writes it: no id, and a Text block's words as markup. */
export const NewsletterAuthoredBlockSchema = z.union([
  AuthoredSectionSchema, AuthoredColumnsSchema, AuthoredCardSchema, AuthoredLeafSchema,
])
export type NewsletterAuthoredBlock = z.infer<typeof NewsletterAuthoredBlockSchema>
/** The same block before its defaults are filled in: what a design's author types. */
export type NewsletterAuthoredBlockInput = z.input<typeof NewsletterAuthoredBlockSchema>
/** What a column holds, as a design's author types it: for a helper that builds a column. */
export type NewsletterAuthoredColumnInput = Array<z.input<typeof AuthoredColumnChildSchema>>

/**
 * Each kind's own settings as a writer names them: what the designer's tools
 * describe to a model, and what a change to a block may name.
 */
export const NEWSLETTER_AUTHORED_SETTINGS = {
  ...BASIC,
  ...ELEMENTS,
  Card: CARD_SETTINGS,
  Columns: { layout: z.enum(NEWSLETTER_COLUMN_LAYOUTS).default('equal'), ...COLUMNS_SETTINGS },
  Section: { background: BandSchema.default(NEWSLETTER_DEFAULT_BAND), ...SECTION_SETTINGS },
} as Record<NewsletterBlockType, z.ZodRawShape>

/**
 * A setting as a change names it: left out when it stays, and `null` — for one
 * that is optional on the block — when it goes back to being nobody's choice.
 */
const changeable = (field: z.ZodTypeAny): z.ZodTypeAny =>
  (field instanceof z.ZodDefault ? field.removeDefault().optional()
    : field instanceof z.ZodOptional ? field.unwrap().nullable().optional() : field.optional())

/** What a change to a block of each kind may name; what a block holds is changed block by block. */
export const CHANGES = Object.fromEntries(Object.entries(NEWSLETTER_AUTHORED_SETTINGS).map(([type, shape]) => [
  type, z.object(Object.fromEntries(Object.entries(shape).map(([key, field]) => [key, changeable(field)]))).strict(),
])) as Record<NewsletterBlockType, z.AnyZodObject>

export const isBasicAuthoredType = (type: string): type is keyof typeof BASIC => (BASIC_TYPES as string[]).includes(type)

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
