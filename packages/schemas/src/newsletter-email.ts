import { z } from 'zod'

import {
  NEWSLETTER_ALIGNS,
  NEWSLETTER_BUTTON_LOOKS,
  NEWSLETTER_BUTTON_SHAPES,
  NEWSLETTER_BUTTON_WIDTHS,
  NEWSLETTER_COLUMN_LAYOUTS,
  NEWSLETTER_COLUMN_SIDES,
  NEWSLETTER_DIVIDER_WIDTHS,
  NEWSLETTER_HEADING_LEVELS,
  NEWSLETTER_PADDINGS,
  NEWSLETTER_PHONE_COLUMNS,
  NEWSLETTER_PICTURE_CORNERS,
  NEWSLETTER_PICTURE_WIDTHS,
  NEWSLETTER_SECTION_SHAPES,
  NEWSLETTER_SIZES,
  NEWSLETTER_SOCIAL_NAMES,
  NEWSLETTER_SOCIAL_NETWORKS,
  NEWSLETTER_SOCIAL_SHAPES,
  NEWSLETTER_SOCIAL_TONES,
  NEWSLETTER_VALIGNS,
  type NewsletterBlockType,
  type NewsletterColumnLayout,
  type NewsletterColumnSide,
} from './newsletter-email-vocabulary.js'
import { escapeNewsletterHtml, newsletterHtmlLinks, newsletterHtmlToText } from './newsletter-email-text.js'
import { NEWSLETTER_DEFAULT_FONT, findNewsletterFont } from './newsletter-fonts.js'
import { isNewsletterStockId } from './newsletter-stock.js'

export * from './newsletter-email-vocabulary.js'
export * from './newsletter-email-text.js'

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

/** A new Section's band: a quiet grey that reads as a band behind any text colour. */
export const NEWSLETTER_DEFAULT_BAND = '#e4e9f0'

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

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A colour is six hex digits after a #.')

/** A link a block opens: empty until it is filled in, else a web, mail or phone address. */
const LinkSchema = z.string().trim().max(NEWSLETTER_EMAIL_LIMITS.urlCharacters).refine(
  (value) => value === '' || /^(https?:\/\/|mailto:|tel:)\S+$/i.test(value),
  'A link starts with https://, http://, mailto: or tel:.',
)

const BlockIdSchema = z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/)
const AlignSchema = z.enum(NEWSLETTER_ALIGNS)
const SizeSchema = z.enum(NEWSLETTER_SIZES)

const block = <Type extends NewsletterBlockType, Props extends z.ZodRawShape>(type: Type, props: Props) =>
  z.object({ props: z.object({ id: BlockIdSchema, ...props }), type: z.literal(type) })

/** The team's own picture: nothing to upload, it is already there. */
/**
 * A setting nobody has chosen is left out, and the email is drawn as it was
 * before the setting existed: every stored email stays valid and looks the same.
 */
const OwnColorSchema = HexColorSchema.optional()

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
  size: SizeSchema.optional(),
})
/** A picture from the team's pictures folder in Documents, by its page id. */
const PictureBlockSchema = block('Picture', {
  align: AlignSchema,
  alt: z.string().max(NEWSLETTER_EMAIL_LIMITS.pictureAltCharacters),
  corners: z.enum(NEWSLETTER_PICTURE_CORNERS).optional(),
  link: LinkSchema,
  pictureId: z.string().uuid().nullable(),
  /** One of Nessie's own pictures (`newsletter-stock.ts`), shown while `pictureId` names none of the team's. */
  stockId: z.string().refine(isNewsletterStockId, 'Not one of the stock pictures.').optional(),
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
const SocialLinkSchema = z.object({ network: z.enum(NEWSLETTER_SOCIAL_NETWORKS), url: LinkSchema })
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

const LeafBlockSchema = z.discriminatedUnion('type', [
  LogoBlockSchema, HeadingBlockSchema, TextBlockSchema, PictureBlockSchema, ButtonBlockSchema, SocialBlockSchema,
  DividerBlockSchema, SpacerBlockSchema,
])
export type NewsletterLeafBlock = z.infer<typeof LeafBlockSchema>

/**
 * Blocks side by side. `middle` holds blocks in three and four columns and
 * `middleRight` in four; each is empty otherwise. With `cellBackground` or
 * `cellBorder` each column is a card of its own.
 */
const ColumnsBlockSchema = block('Columns', {
  cellBackground: OwnColorSchema,
  cellBorder: OwnColorSchema,
  layout: z.enum(NEWSLETTER_COLUMN_LAYOUTS),
  left: z.array(LeafBlockSchema),
  middle: z.array(LeafBlockSchema),
  middleRight: z.array(LeafBlockSchema).default([]),
  phone: z.enum(NEWSLETTER_PHONE_COLUMNS).optional(),
  right: z.array(LeafBlockSchema),
  valign: z.enum(NEWSLETTER_VALIGNS).optional(),
})
export type NewsletterColumnsBlock = z.infer<typeof ColumnsBlockSchema>

const SectionChildSchema = z.union([LeafBlockSchema, ColumnsBlockSchema])
export type NewsletterSectionChild = z.infer<typeof SectionChildSchema>

/**
 * A band of colour from one edge of the email to the other, around the blocks
 * it holds. As a `box` it keeps the email's margins and has corners, and it
 * may have a border.
 */
const SectionBlockSchema = block('Section', {
  background: HexColorSchema,
  blocks: z.array(SectionChildSchema),
  border: OwnColorSchema,
  padding: z.enum(NEWSLETTER_PADDINGS).optional(),
  shape: z.enum(NEWSLETTER_SECTION_SHAPES).optional(),
})
export type NewsletterSectionBlock = z.infer<typeof SectionBlockSchema>

export const NewsletterBlockSchema = z.union([LeafBlockSchema, ColumnsBlockSchema, SectionBlockSchema])
export type NewsletterBlock = z.infer<typeof NewsletterBlockSchema>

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
    ? [entry, ...NEWSLETTER_COLUMN_SIDES.flatMap((side) => entry.props[side])]
    : entry.type === 'Section' ? [entry, ...flatten(entry.props.blocks)] : [entry]))

export const NewsletterEmailDocumentSchema = z.object({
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
export type NewsletterEmailDocument = z.infer<typeof NewsletterEmailDocumentSchema>

export const emptyNewsletterDocument = (): NewsletterEmailDocument => ({
  content: [],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
})

export const newsletterBlocks = (document: NewsletterEmailDocument): NewsletterBlock[] => flatten(document.content)

/** A block id no other block in any document will share. */
export const newNewsletterBlockId = (type: NewsletterBlockType): string =>
  `${type}-${globalThis.crypto.randomUUID()}`

/** What a new Social block shows until its addresses are written. */
export const NEWSLETTER_NEW_SOCIAL_LINKS: readonly NewsletterSocialLink[] = [
  { network: 'facebook', url: '' }, { network: 'instagram', url: '' }, { network: 'linkedin', url: '' },
]

/** A fresh block of a kind, with the words a first-time person can replace. */
export type NewsletterBlockPlaceholders = { button: string; heading: string; text: string }

export const newNewsletterBlock = (
  type: NewsletterBlockType,
  placeholder: NewsletterBlockPlaceholders,
): NewsletterBlock => {
  const id = newNewsletterBlockId(type)
  switch (type) {
    case 'Logo': return { props: { align: 'left', id, size: 'md' }, type }
    case 'Heading': return { props: { align: 'left', id, level: 'h1', text: placeholder.heading }, type }
    case 'Text': return { props: { html: `<p>${escapeNewsletterHtml(placeholder.text)}</p>`, id }, type }
    case 'Picture': return { props: { align: 'center', alt: '', id, link: '', pictureId: null, width: 'full' }, type }
    case 'Button': return { props: { align: 'center', id, label: placeholder.button, url: '' }, type }
    case 'Social':
      return { props: { align: 'center', id, links: NEWSLETTER_NEW_SOCIAL_LINKS.map((link) => ({ ...link })) }, type }
    case 'Columns': return { props: { id, layout: 'equal', left: [], middle: [], middleRight: [], right: [] }, type }
    case 'Section': return { props: { background: NEWSLETTER_DEFAULT_BAND, blocks: [], id }, type }
    case 'Divider': return { props: { id }, type }
    case 'Spacer': return { props: { height: 'md', id }, type }
  }
}

/** The text a recipient reads, in order: what a search and an agent see. */
export const newsletterDocumentText = (document: NewsletterEmailDocument): string =>
  newsletterBlocks(document)
    .flatMap((entry) => (entry.type === 'Heading' ? [entry.props.text]
      : entry.type === 'Text' ? [newsletterHtmlToText(entry.props.html)]
        : entry.type === 'Button' ? [entry.props.label] : []))
    .filter((text) => text.trim().length > 0)
    .join('\n')
    .trim()

export type NewsletterLink = {
  /** What the report calls it: the button's words, the linked text, or the picture's description. */
  label: string
  url: string
}

/**
 * The links a recipient can press, each address once, in reading order. A
 * campaign's link table is this list fixed at send, and a click names its
 * place in it.
 */
export const newsletterLinks = (document: NewsletterEmailDocument): NewsletterLink[] => {
  const found: NewsletterLink[] = []
  const add = (url: string, label: string) => {
    const address = url.trim()
    if (!/^https?:\/\//i.test(address) || found.some((link) => link.url === address)) return
    found.push({ label: label.trim() || address, url: address })
  }
  for (const entry of newsletterBlocks(document)) {
    if (entry.type === 'Button') add(entry.props.url, entry.props.label)
    else if (entry.type === 'Picture') add(entry.props.link, entry.props.alt)
    else if (entry.type === 'Social') {
      for (const link of entry.props.links) {
        add(link.url, link.network === 'website' || link.network === 'email' ? '' : NEWSLETTER_SOCIAL_NAMES[link.network])
      }
    }
    else if (entry.type === 'Text') for (const link of newsletterHtmlLinks(entry.props.html)) add(link.url, link.label)
  }
  return found
}

/** The Documents pictures the email shows, each once. */
export const newsletterPictureIds = (document: NewsletterEmailDocument): string[] => [
  ...new Set(newsletterBlocks(document).flatMap((entry) =>
    (entry.type === 'Picture' && entry.props.pictureId ? [entry.props.pictureId] : []))),
]

export const newsletterUsesLogo = (document: NewsletterEmailDocument): boolean =>
  newsletterBlocks(document).some((entry) => entry.type === 'Logo')

/** What a person should look at before sending: blocks that would arrive empty or lead nowhere. */
export const NEWSLETTER_CONTENT_WARNINGS = [
  'buttonWithoutLink', 'pictureMissing', 'emptyText', 'socialWithoutLink',
] as const
export type NewsletterContentWarning = (typeof NEWSLETTER_CONTENT_WARNINGS)[number]

export const newsletterContentWarnings = (document: NewsletterEmailDocument): NewsletterContentWarning[] => {
  const all = newsletterBlocks(document)
  const warnings: NewsletterContentWarning[] = []
  if (all.some((entry) => entry.type === 'Button' && !entry.props.url.trim())) warnings.push('buttonWithoutLink')
  if (all.some((entry) => entry.type === 'Picture' && !entry.props.pictureId && !entry.props.stockId)) {
    warnings.push('pictureMissing')
  }
  if (all.some((entry) => (entry.type === 'Heading' && !entry.props.text.trim())
    || (entry.type === 'Text' && !newsletterHtmlToText(entry.props.html)))) warnings.push('emptyText')
  if (all.some((entry) => entry.type === 'Social' && entry.props.links.some((link) => !link.url.trim()))) {
    warnings.push('socialWithoutLink')
  }
  return warnings
}
