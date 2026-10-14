import { z } from 'zod'

import { NEWSLETTER_DEFAULT_FONT, findNewsletterFont } from './newsletter-fonts.js'

/**
 * The email a campaign sends, as the builder edits it and the sender renders
 * it: one style and a column of blocks, two deep at most (a Two columns block
 * holds blocks, never another Two columns).
 *
 * The shape is the builder's own (`@puckeditor/core` `Data`: a `root` with
 * props and a `content` list of `{ type, props }`), so what the canvas edits
 * is what is stored, with nothing translated in between. Every other reader —
 * the sent email, the previews, an agent's tools — goes through this module
 * (docs/standards/newsletter.md → "The email").
 */

export const NEWSLETTER_ALIGNS = ['left', 'center', 'right'] as const
export type NewsletterAlign = (typeof NEWSLETTER_ALIGNS)[number]

export const NEWSLETTER_BLOCK_TYPES = [
  'Logo', 'Heading', 'Text', 'Picture', 'Button', 'Columns', 'Divider', 'Spacer',
] as const
export type NewsletterBlockType = (typeof NEWSLETTER_BLOCK_TYPES)[number]

export const NEWSLETTER_SIZES = ['sm', 'md', 'lg'] as const
export type NewsletterSize = (typeof NEWSLETTER_SIZES)[number]

export const NEWSLETTER_COLUMN_LAYOUTS = ['equal', 'wideLeft', 'wideRight'] as const
export type NewsletterColumnLayout = (typeof NEWSLETTER_COLUMN_LAYOUTS)[number]

export const NEWSLETTER_COLUMN_SIDES = ['left', 'right'] as const
export type NewsletterColumnSide = (typeof NEWSLETTER_COLUMN_SIDES)[number]

/** What one email may hold; a document past these is refused, never trimmed. */
export const NEWSLETTER_EMAIL_LIMITS = {
  blocks: 200,
  buttonLabelCharacters: 120,
  headingCharacters: 300,
  pictureAltCharacters: 300,
  /** The rich text of one Text block, markup included. */
  textCharacters: 20_000,
  urlCharacters: 2_000,
} as const

/**
 * The measurements the canvas and the sent email share, in pixels. One table,
 * so a block is the size in the inbox that it was on the canvas.
 */
export const NEWSLETTER_EMAIL_METRICS = {
  blockGap: 16,
  button: { fontSize: 15, paddingX: 22, paddingY: 12, radius: 6 },
  cardPadding: 32,
  cardPaddingPhone: 16,
  cardRadius: 8,
  columnGap: 20,
  footer: { fontSize: 12, lineHeight: 1.6 },
  heading: { h1: { fontSize: 28, lineHeight: 1.2 }, h2: { fontSize: 20, lineHeight: 1.3 } },
  logo: { lg: 80, md: 56, sm: 40 },
  pagePadding: 24,
  spacer: { lg: 48, md: 32, sm: 16 },
  text: { fontSize: 16, lineHeight: 1.55 },
  /** The email's width on a desktop, and the width previews show a phone at. */
  width: 600,
  widthPhone: 360,
} as const

/** The share of the row each side of a Two columns block takes, in percent. */
export const NEWSLETTER_COLUMN_WIDTHS: Record<NewsletterColumnLayout, readonly [number, number]> = {
  equal: [50, 50],
  wideLeft: [66, 34],
  wideRight: [34, 66],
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
const LogoBlockSchema = block('Logo', { align: AlignSchema, size: SizeSchema })
const HeadingBlockSchema = block('Heading', {
  align: AlignSchema,
  level: z.enum(['h1', 'h2']),
  text: z.string().max(NEWSLETTER_EMAIL_LIMITS.headingCharacters),
})
/** Rich text: paragraphs, lists, bold, italic, underline, links (`NEWSLETTER_RICH_TEXT`). */
const TextBlockSchema = block('Text', { html: z.string().max(NEWSLETTER_EMAIL_LIMITS.textCharacters) })
/** A picture from the team's pictures folder in Documents, by its page id. */
const PictureBlockSchema = block('Picture', {
  align: AlignSchema,
  alt: z.string().max(NEWSLETTER_EMAIL_LIMITS.pictureAltCharacters),
  link: LinkSchema,
  pictureId: z.string().uuid().nullable(),
  width: z.enum(['full', 'half']),
})
const ButtonBlockSchema = block('Button', {
  align: AlignSchema,
  label: z.string().max(NEWSLETTER_EMAIL_LIMITS.buttonLabelCharacters),
  url: LinkSchema,
})
const DividerBlockSchema = block('Divider', {})
const SpacerBlockSchema = block('Spacer', { height: SizeSchema })

const LeafBlockSchema = z.discriminatedUnion('type', [
  LogoBlockSchema, HeadingBlockSchema, TextBlockSchema, PictureBlockSchema, ButtonBlockSchema,
  DividerBlockSchema, SpacerBlockSchema,
])
export type NewsletterLeafBlock = z.infer<typeof LeafBlockSchema>

const ColumnsBlockSchema = block('Columns', {
  layout: z.enum(NEWSLETTER_COLUMN_LAYOUTS),
  left: z.array(LeafBlockSchema),
  right: z.array(LeafBlockSchema),
})
export type NewsletterColumnsBlock = z.infer<typeof ColumnsBlockSchema>

export const NewsletterBlockSchema = z.union([LeafBlockSchema, ColumnsBlockSchema])
export type NewsletterBlock = z.infer<typeof NewsletterBlockSchema>

export const NewsletterEmailStyleSchema = z.object({
  /** Buttons and links. */
  accentColor: HexColorSchema,
  /** The page behind the email's white card. */
  backgroundColor: HexColorSchema,
  /** A Google Fonts family (`newsletter-fonts.ts`). */
  fontFamily: z.string().refine((family) => findNewsletterFont(family) !== null, 'Not a Google Fonts family.'),
  textColor: HexColorSchema,
})
export type NewsletterEmailStyle = z.infer<typeof NewsletterEmailStyleSchema>

export const NEWSLETTER_DEFAULT_STYLE: NewsletterEmailStyle = {
  accentColor: '#4f46e5',
  backgroundColor: '#f3f4f6',
  fontFamily: NEWSLETTER_DEFAULT_FONT,
  textColor: '#1f2937',
}

/** Every block in reading order, a Two columns block before what it holds. */
const flatten = (blocks: readonly NewsletterBlock[]): NewsletterBlock[] =>
  blocks.flatMap((entry) => (entry.type === 'Columns' ? [entry, ...entry.props.left, ...entry.props.right] : [entry]))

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
    case 'Columns': return { props: { id, layout: 'equal', left: [], right: [] }, type }
    case 'Divider': return { props: { id }, type }
    case 'Spacer': return { props: { height: 'md', id }, type }
  }
}

export const escapeNewsletterHtml = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

const ENTITIES: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' }

/** The words of a piece of rich text, with a line per paragraph and list item. */
export const newsletterHtmlToText = (html: string): string =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/(p|li|blockquote|ul|ol)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
      if (name.startsWith('#x') || name.startsWith('#X')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16))
      if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)))
      return ENTITIES[name.toLowerCase()] ?? whole
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

const ANCHOR = /<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi

/** The links written into a piece of rich text, in order, each with the words it is on. */
export const newsletterHtmlLinks = (html: string): Array<{ label: string; url: string }> =>
  [...html.matchAll(ANCHOR)].map((match) => ({
    label: newsletterHtmlToText(match[2] ?? ''),
    url: newsletterHtmlToText(match[1] ?? ''),
  }))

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
export const NEWSLETTER_CONTENT_WARNINGS = ['buttonWithoutLink', 'pictureMissing', 'emptyText'] as const
export type NewsletterContentWarning = (typeof NEWSLETTER_CONTENT_WARNINGS)[number]

export const newsletterContentWarnings = (document: NewsletterEmailDocument): NewsletterContentWarning[] => {
  const all = newsletterBlocks(document)
  const warnings: NewsletterContentWarning[] = []
  if (all.some((entry) => entry.type === 'Button' && !entry.props.url.trim())) warnings.push('buttonWithoutLink')
  if (all.some((entry) => entry.type === 'Picture' && !entry.props.pictureId)) warnings.push('pictureMissing')
  if (all.some((entry) => (entry.type === 'Heading' && !entry.props.text.trim())
    || (entry.type === 'Text' && !newsletterHtmlToText(entry.props.html)))) warnings.push('emptyText')
  return warnings
}

/** Where a block sits: the email itself, or one side of a Two columns block. */
export type NewsletterSlot =
  | { container: 'root' }
  | { container: 'column'; id: string; side: NewsletterColumnSide }

const listAt = (document: NewsletterEmailDocument, slot: NewsletterSlot): NewsletterBlock[] | null => {
  if (slot.container === 'root') return document.content
  const columns = document.content.find((entry) => entry.props.id === slot.id)
  return columns && columns.type === 'Columns' ? columns.props[slot.side] : null
}

const withList = (
  document: NewsletterEmailDocument,
  slot: NewsletterSlot,
  next: NewsletterBlock[],
): NewsletterEmailDocument => {
  if (slot.container === 'root') return { ...document, content: next }
  return {
    ...document,
    content: document.content.map((entry) =>
      (entry.props.id === slot.id && entry.type === 'Columns'
        ? { ...entry, props: { ...entry.props, [slot.side]: next as NewsletterLeafBlock[] } } : entry)),
  }
}

/** The slot a block is in and its place there, or nothing when the id is unknown. */
export const locateNewsletterBlock = (
  document: NewsletterEmailDocument,
  id: string,
): { index: number; slot: NewsletterSlot } | null => {
  const atRoot = document.content.findIndex((entry) => entry.props.id === id)
  if (atRoot >= 0) return { index: atRoot, slot: { container: 'root' } }
  for (const entry of document.content) {
    if (entry.type !== 'Columns') continue
    for (const side of NEWSLETTER_COLUMN_SIDES) {
      const index = entry.props[side].findIndex((child) => child.props.id === id)
      if (index >= 0) return { index, slot: { container: 'column', id: entry.props.id, side } }
    }
  }
  return null
}

export const findNewsletterBlock = (document: NewsletterEmailDocument, id: string): NewsletterBlock | null => {
  const where = locateNewsletterBlock(document, id)
  return where ? listAt(document, where.slot)?.[where.index] ?? null : null
}

/**
 * The pure edits an agent's tools make to a stored email. Each answers the
 * document it was given when the change cannot be made (an unknown id, a Two
 * columns block inside another), so a caller compares identities to know.
 */
export const insertNewsletterBlock = (
  document: NewsletterEmailDocument,
  entry: NewsletterBlock,
  target: { index: number; slot: NewsletterSlot },
): NewsletterEmailDocument => {
  if (target.slot.container === 'column' && entry.type === 'Columns') return document
  const list = listAt(document, target.slot)
  if (!list) return document
  const index = Math.max(0, Math.min(target.index, list.length))
  return withList(document, target.slot, [...list.slice(0, index), entry, ...list.slice(index)])
}

export const removeNewsletterBlock = (document: NewsletterEmailDocument, id: string): NewsletterEmailDocument => {
  const where = locateNewsletterBlock(document, id)
  if (!where) return document
  return withList(document, where.slot, (listAt(document, where.slot) ?? []).filter((entry) => entry.props.id !== id))
}

/** Moves a block to a place counted in the document as it is now. */
export const moveNewsletterBlock = (
  document: NewsletterEmailDocument,
  id: string,
  target: { index: number; slot: NewsletterSlot },
): NewsletterEmailDocument => {
  const where = locateNewsletterBlock(document, id)
  const entry = findNewsletterBlock(document, id)
  if (!where || !entry) return document
  if (target.slot.container === 'column' && (entry.type === 'Columns' || target.slot.id === id)) return document
  const sameSlot = where.slot.container === 'root' ? target.slot.container === 'root'
    : target.slot.container === 'column' && target.slot.id === where.slot.id && target.slot.side === where.slot.side
  const index = sameSlot && where.index < target.index ? target.index - 1 : target.index
  return insertNewsletterBlock(removeNewsletterBlock(document, id), entry, { index, slot: target.slot })
}

/** Changes a block's own settings; its id, its kind and what a Two columns block holds stay. */
export const updateNewsletterBlock = (
  document: NewsletterEmailDocument,
  id: string,
  patch: Record<string, unknown>,
): NewsletterEmailDocument => {
  const where = locateNewsletterBlock(document, id)
  if (!where) return document
  const changes = Object.fromEntries(Object.entries(patch).filter(([key]) => !['id', 'left', 'right'].includes(key)))
  const list = listAt(document, where.slot) ?? []
  return withList(document, where.slot, list.map((entry) =>
    (entry.props.id === id ? { ...entry, props: { ...entry.props, ...changes } } as NewsletterBlock : entry)))
}

export const updateNewsletterStyle = (
  document: NewsletterEmailDocument,
  patch: Partial<NewsletterEmailStyle>,
): NewsletterEmailDocument => ({ ...document, root: { props: { ...document.root.props, ...patch } } })
