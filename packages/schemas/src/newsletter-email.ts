import { z } from 'zod'

import {
  NEWSLETTER_BUTTON_LOOKS,
  NEWSLETTER_BUTTON_SHAPES,
  NEWSLETTER_BUTTON_WIDTHS,
  NEWSLETTER_CARD_RADII,
  NEWSLETTER_COLUMN_LAYOUTS,
  NEWSLETTER_COLUMN_SIDES,
  NEWSLETTER_DIVIDER_WIDTHS,
  NEWSLETTER_HEADING_LEVELS,
  NEWSLETTER_PADDINGS,
  NEWSLETTER_PHONE_COLUMNS,
  NEWSLETTER_PICTURE_CORNERS,
  NEWSLETTER_PICTURE_WIDTHS,
  NEWSLETTER_SECTION_SHAPES,
  NEWSLETTER_SOCIAL_NETWORKS,
  NEWSLETTER_SOCIAL_SHAPES,
  NEWSLETTER_SOCIAL_TONES,
  NEWSLETTER_VALIGNS,
  type NewsletterCardRadius,
  type NewsletterColumnLayout,
  type NewsletterColumnSide,
  type NewsletterPadding,
  type NewsletterPhoneColumns,
  type NewsletterSectionShape,
  type NewsletterValign,
} from './newsletter-email-vocabulary.js'
import { NEWSLETTER_DEFAULT_FONT, findNewsletterFont } from './newsletter-fonts.js'
import { NewsletterElementBlockSchemas, type NewsletterElementBlock } from './newsletter-email-elements.js'
import {
  AlignSchema,
  HexColorSchema,
  LinkSchema,
  NEWSLETTER_EMAIL_LIMITS,
  OwnColorSchema,
  PictureRefShape,
  SizeSchema,
  newsletterBlockSchema as block,
} from './newsletter-email-primitives.js'

export * from './newsletter-email-vocabulary.js'
export * from './newsletter-email-text.js'
export * from './newsletter-email-primitives.js'
export * from './newsletter-email-elements.js'
export * from './newsletter-email-fresh.js'
export * from './newsletter-email-read.js'

/**
 * The email a campaign sends, as the builder edits it and the sender renders
 * it: one style and a column of blocks, three deep at most. A Section is a
 * band of colour across the email and sits in the email itself; it holds
 * blocks and Columns. A Columns block holds blocks in two or three columns,
 * never another Columns block or a Section.
 *
 * The shape is the builder's own (`@puckeditor/core` `Data`: a `root` with
 * props and a `content` list of `{ type, props }`), so what the canvas edits
 * is what is stored, with nothing translated in between. Every other reader —
 * the sent email, the previews, an agent's tools — goes through this module
 * (docs/standards/newsletter.md → "The email").
 */

/**
 * The measurements the canvas and the sent email share, in pixels. One table,
 * so a block is the size in the inbox that it was on the canvas.
 */
export const NEWSLETTER_EMAIL_METRICS = {
  /** A Section's own space above and below what it holds; `paddingY` is the size nobody chose. */
  band: { padding: { lg: 40, md: 24, none: 0, sm: 12 }, paddingY: 24 },
  blockGap: 16,
  /** A box's space at its sides, and its corners. */
  box: { paddingX: 24, radius: 8 },
  button: {
    fontSize: 15, paddingX: 22, paddingY: 12, radius: 6,
    radii: { pill: 999, rounded: 6, square: 0 },
    sizes: {
      lg: { fontSize: 17, paddingX: 30, paddingY: 16 },
      md: { fontSize: 15, paddingX: 22, paddingY: 12 },
      sm: { fontSize: 13, paddingX: 14, paddingY: 8 },
    },
  },
  /** A Card: its space inside and its corners, by the setting; `md` is what nobody chose. */
  card: { padding: { lg: 24, md: 16, none: 0, sm: 10 }, radius: { lg: 16, md: 8, none: 0 } },
  cardPadding: 32,
  cardPaddingPhone: 16,
  cardRadius: 8,
  /** A column drawn as a card: its own space inside, and its corners. */
  cell: { padding: 16, radius: 8 },
  columnGap: 20,
  divider: { short: 80, thickness: { lg: 4, md: 2, sm: 1 } },
  footer: { fontSize: 12, lineHeight: 1.6 },
  heading: {
    display: { fontSize: 40, lineHeight: 1.1 },
    /** A display heading on a phone, where forty pixels is two words a line. */
    displayPhone: 30,
    giant: { fontSize: 60, lineHeight: 1.02 },
    giantPhone: 40,
    h1: { fontSize: 28, lineHeight: 1.2 },
    h2: { fontSize: 20, lineHeight: 1.3 },
    h3: { fontSize: 16, lineHeight: 1.35 },
  },
  logo: { lg: 80, md: 56, sm: 40 },
  pagePadding: 24,
  /** The share of the room a picture takes. */
  picture: { full: 1, half: 0.5, quarter: 0.25, third: 1 / 3 },
  pictureRadius: 4,
  social: { gap: 12, lg: 40, md: 32, sm: 24 },
  spacer: { lg: 48, md: 32, sm: 16 },
  text: { fontSize: 16, lineHeight: 1.55, sizes: { lg: 18, md: 16, sm: 13 } },
  /** The email's width on a desktop, and the width previews show a phone at. */
  width: 600,
  widthPhone: 360,
} as const

/** The share of the row each column takes, left to right, in percent. */
export const NEWSLETTER_COLUMN_WIDTHS: Record<NewsletterColumnLayout, readonly number[]> = {
  equal: [50, 50],
  narrowLeft: [25, 75],
  narrowRight: [75, 25],
  quarters: [25, 25, 25, 25],
  thirds: [33.33, 33.34, 33.33],
  wideLeft: [66, 34],
  wideRight: [34, 66],
}

/** The columns a layout shows, left to right: three have a middle, four a second one beside it. */
export const newsletterColumnSides = (layout: NewsletterColumnLayout): readonly NewsletterColumnSide[] =>
  (layout === 'quarters' ? NEWSLETTER_COLUMN_SIDES
    : layout === 'thirds' ? ['left', 'middle', 'right'] : ['left', 'right'])

type ColumnLists<Held> = Record<NewsletterColumnSide, Held[]>

/**
 * What each column holds once the layout is `layout`: a column the layout no
 * longer shows hands its blocks to the nearest one before it that it does, so
 * fewer columns never lose a block.
 */
export const newsletterColumnsFor = <Held>(
  layout: NewsletterColumnLayout,
  held: ColumnLists<Held>,
): ColumnLists<Held> => {
  const shown = new Set(newsletterColumnSides(layout))
  const next: ColumnLists<Held> = { left: [], middle: [], middleRight: [], right: [...held.right] }
  let keeper: NewsletterColumnSide = 'left'
  for (const side of NEWSLETTER_COLUMN_SIDES) {
    if (side === 'right') continue
    if (shown.has(side)) keeper = side
    next[keeper] = [...next[keeper], ...held[side]]
  }
  return next
}


/**
 * The markup a Text block's rich text may hold. The server reduces what it is
 * given to exactly this before storing it, so nothing else ever reaches the
 * canvas of the next person to open the campaign, or a recipient.
 */
export const NEWSLETTER_RICH_TEXT = {
  attributes: { a: ['href'], p: ['style'] },
  schemes: ['http', 'https', 'mailto', 'tel'],
  /** The one style a paragraph keeps: where its text sits. */
  styles: { p: { 'text-align': ['left', 'center', 'right'] } },
  tags: ['p', 'br', 'strong', 'em', 'u', 's', 'a', 'ul', 'ol', 'li', 'blockquote'],
} as const

const LogoBlockSchema = block('Logo', { align: AlignSchema, size: SizeSchema })
const HeadingBlockSchema = block('Heading', {
  align: AlignSchema,
  /** Its own colour; left out, the colour that reads where it sits. */
  color: OwnColorSchema,
  level: z.enum(NEWSLETTER_HEADING_LEVELS),
  text: z.string().max(NEWSLETTER_EMAIL_LIMITS.headingCharacters),
})
/** Rich text: paragraphs, lists, bold, italic, underline, links (`NEWSLETTER_RICH_TEXT`). */
const TextBlockSchema = block('Text', {
  color: OwnColorSchema,
  html: z.string().max(NEWSLETTER_EMAIL_LIMITS.textCharacters),
  /** A quieter tone for a date, a caption, the small print: as quiet as still reads where it sits. */
  quiet: z.boolean().optional(),
  size: SizeSchema.optional(),
})
/** A picture from the team's pictures folder in Documents, by its page id. */
const PictureBlockSchema = block('Picture', {
  align: AlignSchema,
  alt: z.string().max(NEWSLETTER_EMAIL_LIMITS.pictureAltCharacters),
  corners: z.enum(NEWSLETTER_PICTURE_CORNERS).optional(),
  link: LinkSchema,
  ...PictureRefShape,
  width: z.enum(NEWSLETTER_PICTURE_WIDTHS),
})
const ButtonBlockSchema = block('Button', {
  align: AlignSchema,
  /** Its own colour; left out, the email's accent. */
  color: OwnColorSchema,
  label: z.string().max(NEWSLETTER_EMAIL_LIMITS.buttonLabelCharacters),
  look: z.enum(NEWSLETTER_BUTTON_LOOKS).optional(),
  size: SizeSchema.optional(),
  url: LinkSchema,
  width: z.enum(NEWSLETTER_BUTTON_WIDTHS).optional(),
})
export const NewsletterSocialLinkSchema = z.object({ network: z.enum(NEWSLETTER_SOCIAL_NETWORKS), url: LinkSchema })
const SocialLinkSchema = NewsletterSocialLinkSchema
export type NewsletterSocialLink = z.infer<typeof SocialLinkSchema>
/** A row of icons, each leading to one of the team's own pages elsewhere. */
const SocialBlockSchema = block('Social', {
  align: AlignSchema,
  links: z.array(SocialLinkSchema).max(NEWSLETTER_EMAIL_LIMITS.socialLinks),
  iconShape: z.enum(NEWSLETTER_SOCIAL_SHAPES).optional(),
  size: SizeSchema.optional(),
  tone: z.enum(NEWSLETTER_SOCIAL_TONES).optional(),
})
const DividerBlockSchema = block('Divider', {
  align: AlignSchema.optional(),
  color: OwnColorSchema,
  thickness: SizeSchema.optional(),
  width: z.enum(NEWSLETTER_DIVIDER_WIDTHS).optional(),
})
const SpacerBlockSchema = block('Spacer', { height: SizeSchema })

const BasicLeafSchema = z.discriminatedUnion('type', [
  LogoBlockSchema, HeadingBlockSchema, TextBlockSchema, PictureBlockSchema, ButtonBlockSchema, SocialBlockSchema,
  DividerBlockSchema, SpacerBlockSchema,
])
/** The first blocks: the parts an email is assembled from. */
export type NewsletterBasicBlock = z.infer<typeof BasicLeafSchema>
/** A single block: one that holds no other. */
export type NewsletterLeafBlock = NewsletterBasicBlock | NewsletterElementBlock

/**
 * The blocks that hold others name their types outright, and their schemas
 * are held to those names: thirty kinds nested four deep is more than a
 * compiler will write out as an inferred type.
 */
type Checked<Block> = z.ZodType<Block, z.ZodTypeDef, unknown>

const LeafBlockSchema: Checked<NewsletterLeafBlock> = z.union([
  BasicLeafSchema, z.discriminatedUnion('type', [...NewsletterElementBlockSchemas]),
])

/**
 * A container for single blocks, with a colour, an outline and corners of its
 * own. It goes wherever a single block does — the email, a Section, a column —
 * so a column can hold several, each a card.
 */
export type NewsletterCardBlock = {
  props: {
    background?: string | undefined
    blocks: NewsletterLeafBlock[]
    border?: string | undefined
    id: string
    padding?: NewsletterPadding | undefined
    radius?: NewsletterCardRadius | undefined
  }
  type: 'Card'
}
const CardBlockSchema: Checked<NewsletterCardBlock> = block('Card', {
  background: OwnColorSchema,
  blocks: z.array(LeafBlockSchema),
  border: OwnColorSchema,
  padding: z.enum(NEWSLETTER_PADDINGS).optional(),
  radius: z.enum(NEWSLETTER_CARD_RADII).optional(),
})

/** What a column holds: single blocks and Cards. */
export type NewsletterColumnChild = NewsletterCardBlock | NewsletterLeafBlock
const ColumnChildSchema: Checked<NewsletterColumnChild> = z.union([LeafBlockSchema, CardBlockSchema])

/**
 * Blocks side by side. `middle` holds blocks in three and four columns and
 * `middleRight` in four; each is empty otherwise. With `cellBackground` or
 * `cellBorder` each column is a card of its own.
 */
export type NewsletterColumnsBlock = {
  props: {
    cellBackground?: string | undefined
    cellBorder?: string | undefined
    flip?: boolean | undefined
    id: string
    layout: NewsletterColumnLayout
    left: NewsletterColumnChild[]
    middle: NewsletterColumnChild[]
    middleRight: NewsletterColumnChild[]
    phone?: NewsletterPhoneColumns | undefined
    right: NewsletterColumnChild[]
    valign?: NewsletterValign | undefined
  }
  type: 'Columns'
}
const ColumnsBlockSchema: Checked<NewsletterColumnsBlock> = block('Columns', {
  cellBackground: OwnColorSchema,
  cellBorder: OwnColorSchema,
  /**
   * On a desktop the columns run right to left; on a phone they stack as
   * written. So a picture written first is above its words on a phone whichever
   * side it is on, and rows can alternate sides.
   */
  flip: z.boolean().optional(),
  layout: z.enum(NEWSLETTER_COLUMN_LAYOUTS),
  left: z.array(ColumnChildSchema),
  middle: z.array(ColumnChildSchema),
  middleRight: z.array(ColumnChildSchema).default([]),
  phone: z.enum(NEWSLETTER_PHONE_COLUMNS).optional(),
  right: z.array(ColumnChildSchema),
  valign: z.enum(NEWSLETTER_VALIGNS).optional(),
})

export type NewsletterSectionChild = NewsletterCardBlock | NewsletterColumnsBlock | NewsletterLeafBlock
const SectionChildSchema: Checked<NewsletterSectionChild> =
  z.union([LeafBlockSchema, CardBlockSchema, ColumnsBlockSchema])

/**
 * A band of colour from one edge of the email to the other, around the blocks
 * it holds. As a `box` it keeps the email's margins and has corners, and it
 * may have a border.
 */
export type NewsletterSectionBlock = {
  props: {
    background: string
    blocks: NewsletterSectionChild[]
    border?: string | undefined
    id: string
    padding?: NewsletterPadding | undefined
    shape?: NewsletterSectionShape | undefined
  }
  type: 'Section'
}
const SectionBlockSchema: Checked<NewsletterSectionBlock> = block('Section', {
  background: HexColorSchema,
  blocks: z.array(SectionChildSchema),
  border: OwnColorSchema,
  padding: z.enum(NEWSLETTER_PADDINGS).optional(),
  shape: z.enum(NEWSLETTER_SECTION_SHAPES).optional(),
})

export type NewsletterBlock = NewsletterSectionBlock | NewsletterSectionChild
export const NewsletterBlockSchema: Checked<NewsletterBlock> = z.union([
  LeafBlockSchema, CardBlockSchema, ColumnsBlockSchema, SectionBlockSchema,
])

const FontFamilySchema = z.string()
  .refine((family) => findNewsletterFont(family) !== null, 'Not a Google Fonts family.')

export const NewsletterEmailStyleSchema = z.object({
  /** Buttons and links. */
  accentColor: HexColorSchema,
  /** The page behind the email's card. */
  backgroundColor: HexColorSchema,
  /** Every button's corners; left out, rounded. */
  buttonShape: z.enum(NEWSLETTER_BUTTON_SHAPES).optional(),
  /** The card the email is written on; left out, white. */
  cardColor: OwnColorSchema,
  /** A Google Fonts family (`newsletter-fonts.ts`). */
  fontFamily: FontFamilySchema,
  /** The headings' own family; left out, they are set in `fontFamily`. */
  headingFontFamily: FontFamilySchema.optional(),
  textColor: HexColorSchema,
})
export type NewsletterEmailStyle = z.infer<typeof NewsletterEmailStyleSchema>

export const NEWSLETTER_DEFAULT_STYLE: NewsletterEmailStyle = {
  accentColor: '#4f46e5',
  backgroundColor: '#f3f4f6',
  fontFamily: NEWSLETTER_DEFAULT_FONT,
  textColor: '#1f2937',
}

/** Every block in reading order, a Section or a Columns block before what it holds. */
const flatten = (blocks: readonly NewsletterBlock[]): NewsletterBlock[] =>
  blocks.flatMap((entry) => (entry.type === 'Columns'
    ? [entry, ...flatten(NEWSLETTER_COLUMN_SIDES.flatMap((side) => entry.props[side]))]
    : entry.type === 'Section' || entry.type === 'Card' ? [entry, ...flatten(entry.props.blocks)] : [entry]))

export type NewsletterEmailDocument = { content: NewsletterBlock[]; root: { props: NewsletterEmailStyle } }

export const NewsletterEmailDocumentSchema: Checked<NewsletterEmailDocument> = z.object({
  content: z.array(NewsletterBlockSchema),
  root: z.object({ props: NewsletterEmailStyleSchema }),
}).superRefine((document, context) => {
  const all = flatten(document.content)
  if (all.length > NEWSLETTER_EMAIL_LIMITS.blocks) {
    context.addIssue({ code: 'custom', message: `An email holds at most ${NEWSLETTER_EMAIL_LIMITS.blocks} blocks.` })
  }
  if (new Set(all.map((entry) => entry.props.id)).size !== all.length) {
    context.addIssue({ code: 'custom', message: 'Two blocks share an id.' })
  }
  const stray = (entry: NewsletterBlock) => entry.type === 'Columns' && NEWSLETTER_COLUMN_SIDES.some((side) =>
    entry.props[side].length > 0 && !newsletterColumnSides(entry.props.layout).includes(side))
  if (all.some(stray)) {
    context.addIssue({ code: 'custom', message: 'Only three and four columns hold blocks in the middle.' })
  }
})

export const emptyNewsletterDocument = (): NewsletterEmailDocument => ({
  content: [],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
})

export const newsletterBlocks = (document: NewsletterEmailDocument): NewsletterBlock[] => flatten(document.content)
