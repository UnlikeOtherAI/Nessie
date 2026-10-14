import { z } from 'zod'

import { NEWSLETTER_LIMITS } from './newsletter.js'
import {
  isNewsletterLinkAddress,
  newsletterHtmlToMarkup,
  newsletterMarkupToHtml,
  newsletterRichTextAlign,
} from './newsletter-designer-markup.js'
import {
  applyNewsletterDesignerOperation,
  type NewsletterDesignerOperation,
  type NewsletterDesignerPlace,
  type NewsletterDesignerState,
} from './newsletter-designer-operations.js'
import {
  NEWSLETTER_ALIGNS,
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_COLUMN_LAYOUTS,
  NEWSLETTER_COLUMN_SIDES,
  NEWSLETTER_EMAIL_LIMITS,
  NEWSLETTER_SIZES,
  NewsletterEmailDocumentSchema,
  NewsletterEmailStyleSchema,
  findNewsletterBlock,
  newNewsletterBlockId,
  newsletterBlocks,
  type NewsletterBlock,
  type NewsletterBlockType,
  type NewsletterEmailStyle,
  type NewsletterLeafBlock,
} from './newsletter-email.js'
import { findNewsletterFont, newsletterFonts } from './newsletter-fonts.js'

/**
 * The newsletter designer's whole vocabulary (docs/standards/newsletter.md →
 * "Agents"): seven tools that edit the email open on the canvas, and what a
 * call's arguments must be. A model writes a block in a compact form — its
 * kind and its settings, a Text block's words as markup — and
 * `resolveNewsletterDesignerCall` turns one call into the checked operation
 * the browser applies. Nothing here saves: the builder's own save does.
 */

const AlignSchema = z.enum(NEWSLETTER_ALIGNS)
const SizeSchema = z.enum(NEWSLETTER_SIZES)
const BlockRefSchema = z.string().min(1).max(80)
const LINK_RULE = 'A link starts with https://, http://, mailto: or tel:.'
const LinkSchema = z.string().trim().max(NEWSLETTER_EMAIL_LIMITS.urlCharacters)
  .refine((value) => value === '' || isNewsletterLinkAddress(value), LINK_RULE)

/** Each kind's own settings, as a model writes them. The canvas's defaults are the defaults here. */
const AUTHORED = {
  Logo: { align: AlignSchema.default('left'), size: SizeSchema.default('md') },
  Heading: {
    text: z.string().max(NEWSLETTER_EMAIL_LIMITS.headingCharacters),
    level: z.enum(['h1', 'h2']).default('h1'),
    align: AlignSchema.default('left'),
  },
  // Markup is shorter than the rich text it becomes; the stored limit is checked on the email.
  Text: { text: z.string().max(NEWSLETTER_EMAIL_LIMITS.textCharacters), align: AlignSchema.default('left') },
  Picture: {
    pictureId: z.string().uuid().nullable().default(null),
    alt: z.string().max(NEWSLETTER_EMAIL_LIMITS.pictureAltCharacters).default(''),
    link: LinkSchema.default(''),
    width: z.enum(['full', 'half']).default('full'),
    align: AlignSchema.default('center'),
  },
  Button: {
    label: z.string().max(NEWSLETTER_EMAIL_LIMITS.buttonLabelCharacters),
    url: LinkSchema.default(''),
    align: AlignSchema.default('center'),
  },
  Divider: {},
  Spacer: { height: SizeSchema.default('md') },
} as const

const AuthoredLeafSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Logo'), ...AUTHORED.Logo }).strict(),
  z.object({ type: z.literal('Heading'), ...AUTHORED.Heading }).strict(),
  z.object({ type: z.literal('Text'), ...AUTHORED.Text }).strict(),
  z.object({ type: z.literal('Picture'), ...AUTHORED.Picture }).strict(),
  z.object({ type: z.literal('Button'), ...AUTHORED.Button }).strict(),
  z.object({ type: z.literal('Divider'), ...AUTHORED.Divider }).strict(),
  z.object({ type: z.literal('Spacer'), ...AUTHORED.Spacer }).strict(),
])
type AuthoredLeaf = z.infer<typeof AuthoredLeafSchema>

const AuthoredColumnsSchema = z.object({
  type: z.literal('Columns'),
  layout: z.enum(NEWSLETTER_COLUMN_LAYOUTS).default('equal'),
  left: z.array(AuthoredLeafSchema).default([]),
  right: z.array(AuthoredLeafSchema).default([]),
}).strict()

/** A block as the designer writes it: no id, and a Text block's words as markup. */
export const NewsletterAuthoredBlockSchema = z.union([AuthoredLeafSchema, AuthoredColumnsSchema])
export type NewsletterAuthoredBlock = z.infer<typeof NewsletterAuthoredBlockSchema>

/** What a change to a block of each kind may name; a Columns block's sides are changed block by block. */
const CHANGES = {
  ...Object.fromEntries(Object.entries(AUTHORED).map(([type, shape]) => [
    type,
    z.object(Object.fromEntries(Object.entries(shape).map(([key, field]) => [
      key, (field instanceof z.ZodDefault ? field.removeDefault() : field).optional(),
    ]))).strict(),
  ])),
  Columns: z.object({ layout: z.enum(NEWSLETTER_COLUMN_LAYOUTS).optional() }).strict(),
} as Record<NewsletterBlockType, z.AnyZodObject>

const PlaceShape = {
  before: BlockRefSchema.optional(),
  after: BlockRefSchema.optional(),
  into: z.object({ columns: BlockRefSchema, side: z.enum(NEWSLETTER_COLUMN_SIDES) }).strict().optional(),
}

const StyleArgsSchema = z.object({
  fontFamily: z.string().trim().min(1).max(100).optional(),
  accentColor: NewsletterEmailStyleSchema.shape.accentColor.optional(),
  backgroundColor: NewsletterEmailStyleSchema.shape.backgroundColor.optional(),
  textColor: NewsletterEmailStyleSchema.shape.textColor.optional(),
}).strict()

const ARGS = {
  email_set: z.object({ style: StyleArgsSchema.optional(), blocks: z.array(NewsletterAuthoredBlockSchema) }).strict(),
  email_insert_block: z.object({ block: NewsletterAuthoredBlockSchema, ...PlaceShape }).strict(),
  email_update_block: z.object({ id: BlockRefSchema }).passthrough(),
  email_move_block: z.object({ id: BlockRefSchema, ...PlaceShape }).strict(),
  email_remove_block: z.object({ id: BlockRefSchema }).strict(),
  email_set_style: StyleArgsSchema,
  email_set_subject: z.object({
    subject: z.string().trim().max(NEWSLETTER_LIMITS.subjectCharacters).optional(),
    previewText: z.string().trim().max(NEWSLETTER_LIMITS.previewTextCharacters).optional(),
  }).strict(),
} as const

export type NewsletterDesignerToolName = keyof typeof ARGS
export const NEWSLETTER_DESIGNER_TOOL_NAMES = Object.keys(ARGS) as NewsletterDesignerToolName[]
export const isNewsletterDesignerTool = (name: string): name is NewsletterDesignerToolName => Object.hasOwn(ARGS, name)

// ─── What the model is offered ─────────────────────────────────────────────

const MARKUP = 'Markup: a blank line between paragraphs; "- " starts a list item, "1. " a numbered one, "> " a '
  + 'quotation; **bold**, *italic*, [the words](https://address).'

const SETTINGS = {
  text: { type: 'string', description: `Heading: plain words. Text: ${MARKUP}` },
  level: { type: 'string', enum: ['h1', 'h2'], description: 'Heading: h1 is the email\'s title, h2 a section.' },
  align: { type: 'string', enum: [...NEWSLETTER_ALIGNS] },
  label: { type: 'string', description: 'Button: its words.' },
  url: { type: 'string', description: `Button: where it leads. ${LINK_RULE}` },
  pictureId: {
    type: 'string',
    description: 'Picture: an id from the pictures listed. Left out, the block is a placeholder the person fills.',
  },
  alt: { type: 'string', description: 'Picture: what it shows, for a reader who cannot see it.' },
  link: { type: 'string', description: `Picture: where a press on it leads. ${LINK_RULE}` },
  width: { type: 'string', enum: ['full', 'half'], description: 'Picture.' },
  size: { type: 'string', enum: [...NEWSLETTER_SIZES], description: 'Logo.' },
  height: { type: 'string', enum: [...NEWSLETTER_SIZES], description: 'Spacer.' },
  layout: { type: 'string', enum: [...NEWSLETTER_COLUMN_LAYOUTS], description: 'Columns.' },
} as const

const LEAF_TYPES = NEWSLETTER_BLOCK_TYPES.filter((type) => type !== 'Columns')
const LEAF_SETTINGS = Object.fromEntries(Object.entries(SETTINGS).filter(([key]) => key !== 'layout'))
const LEAF = {
  type: 'object',
  properties: { type: { type: 'string', enum: LEAF_TYPES }, ...LEAF_SETTINGS },
  required: ['type'],
}
const BLOCK = {
  type: 'object',
  description: 'A block: its type and that type\'s settings. Logo is the team\'s own logo. A Columns block holds '
    + 'blocks in left and right, and never another Columns block.',
  properties: {
    type: { type: 'string', enum: [...NEWSLETTER_BLOCK_TYPES] },
    ...SETTINGS,
    left: { type: 'array', items: LEAF },
    right: { type: 'array', items: LEAF },
  },
  required: ['type'],
}
const PLACE = {
  before: { type: 'string', description: 'A block id: goes just before it.' },
  after: { type: 'string', description: 'A block id: goes just after it.' },
  into: {
    type: 'object',
    description: 'The end of one side of a Columns block.',
    properties: { columns: { type: 'string' }, side: { type: 'string', enum: [...NEWSLETTER_COLUMN_SIDES] } },
    required: ['columns', 'side'],
  },
}
const STYLE = {
  fontFamily: { type: 'string', description: 'A Google Fonts family, by its name.' },
  accentColor: { type: 'string', description: 'Buttons and links, as #rrggbb.' },
  backgroundColor: { type: 'string', description: 'The page behind the email, as #rrggbb.' },
  textColor: { type: 'string', description: 'As #rrggbb.' },
}

const tool = (name: NewsletterDesignerToolName, description: string, properties: object, required: string[]) =>
  ({ type: 'function' as const, function: { name, description, parameters: { type: 'object', properties, required } } })

/** The tools as an OpenAI-compatible request declares them. Their enums are the contract's own lists. */
export const NEWSLETTER_DESIGNER_TOOLS = [
  tool('email_set', 'Replace the whole email: every block, in order, and optionally the style.', {
    blocks: { type: 'array', items: BLOCK },
    style: { type: 'object', properties: STYLE },
  }, ['blocks']),
  tool('email_insert_block', 'Add one block. With no place it goes last.', { block: BLOCK, ...PLACE }, ['block']),
  tool('email_update_block', 'Change a block\'s settings; name only what changes.', {
    id: { type: 'string' }, ...SETTINGS,
  }, ['id']),
  tool('email_move_block', 'Move a block. With no place it goes last.', { id: { type: 'string' }, ...PLACE }, ['id']),
  tool('email_remove_block', 'Remove a block; a Columns block goes with what it holds.', { id: { type: 'string' } }, ['id']),
  tool('email_set_style', 'Change the email\'s font or colours; name only what changes.', STYLE, []),
  tool('email_set_subject', 'Change the subject line or the preview text; name only what changes.', {
    subject: { type: 'string' },
    previewText: { type: 'string', description: 'The line a mail app shows after the subject.' },
  }, []),
]

// ─── What the model is shown ───────────────────────────────────────────────

type ViewBlock = { id: string; type: NewsletterBlockType } & Record<string, unknown>

const viewOf = (entry: NewsletterBlock): ViewBlock => {
  if (entry.type === 'Text') {
    const { html, id } = entry.props
    const align = newsletterRichTextAlign(html)
    return { id, type: entry.type, text: newsletterHtmlToMarkup(html), ...(align && align !== 'left' ? { align } : {}) }
  }
  if (entry.type === 'Columns') {
    const { id, layout, left, right } = entry.props
    return { id, type: entry.type, layout, left: left.map(viewOf), right: right.map(viewOf) }
  }
  const { id, ...settings } = entry.props
  return { id, type: entry.type, ...settings }
}

/** The email as the designer reads it: every block with its id, a Text block's words as markup. */
export const newsletterDesignerView = (state: NewsletterDesignerState): {
  subject: string
  previewText: string
  style: NewsletterEmailStyle
  blocks: ViewBlock[]
} => {
  const { accentColor, backgroundColor, fontFamily, textColor } = state.document.root.props
  return {
    subject: state.subject,
    previewText: state.previewText,
    style: { accentColor, backgroundColor, fontFamily, textColor },
    blocks: state.document.content.map(viewOf),
  }
}

// ─── One call, checked ─────────────────────────────────────────────────────

export type NewsletterDesignerContext = {
  /** The pictures the designer may place: the team's folder as the request listed it. */
  pictureIds: ReadonlySet<string>
  /** A new block's id; the contract's own generator unless a test says otherwise. */
  newId?: (type: NewsletterBlockType) => string
}

export type NewsletterDesignerResolved =
  /** `note` is what the model is told: the ids it will need next. */
  | { ok: true; operation: NewsletterDesignerOperation; note: string }
  | { ok: false; reason: string }

class Refusal extends Error {}

const issuesOf = (error: z.ZodError): string =>
  error.issues.map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`).join('; ')

const parse = <Schema extends z.ZodTypeAny>(schema: Schema, value: unknown): z.infer<Schema> => {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new Refusal(issuesOf(parsed.error))
  return parsed.data as z.infer<Schema>
}

/** A picture the designer names is one it was shown, or one the email already shows. */
const vetPicture = (pictureId: string | null, state: NewsletterDesignerState, context: NewsletterDesignerContext) => {
  if (pictureId === null || context.pictureIds.has(pictureId)) return
  const inEmail = newsletterBlocks(state.document).some((entry) =>
    entry.type === 'Picture' && entry.props.pictureId === pictureId)
  if (!inEmail) throw new Refusal(`"${pictureId}" is not one of the pictures listed. Use a listed id, or leave pictureId out.`)
}

const leafOf = (
  authored: AuthoredLeaf,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): NewsletterLeafBlock => {
  const id = (context.newId ?? newNewsletterBlockId)(authored.type)
  if (authored.type === 'Text') {
    return { type: authored.type, props: { html: newsletterMarkupToHtml(authored.text, authored.align), id } }
  }
  if (authored.type === 'Picture') vetPicture(authored.pictureId, state, context)
  const { type, ...settings } = authored
  return { type, props: { ...settings, id } } as NewsletterLeafBlock
}

const blockOf = (
  authored: NewsletterAuthoredBlock,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): NewsletterBlock => {
  if (authored.type !== 'Columns') return leafOf(authored, state, context)
  return {
    type: authored.type,
    props: {
      id: (context.newId ?? newNewsletterBlockId)(authored.type),
      layout: authored.layout,
      left: authored.left.map((child) => leafOf(child, state, context)),
      right: authored.right.map((child) => leafOf(child, state, context)),
    },
  }
}

const placeOf = (args: { before?: string | undefined; after?: string | undefined
  into?: { columns: string; side: 'left' | 'right' } | undefined }): NewsletterDesignerPlace => {
  const named = [args.before, args.after, args.into].filter((value) => value !== undefined).length
  if (named > 1) throw new Refusal('Name one place: before, after or into.')
  if (args.before !== undefined) return { before: args.before }
  if (args.after !== undefined) return { after: args.after }
  if (args.into !== undefined) return { into: args.into }
  return { at: 'end' }
}

/** A family by its name however it is cased: the catalogue's own spelling is what the email stores. */
const styleOf = (args: z.infer<typeof StyleArgsSchema>): Partial<NewsletterEmailStyle> => {
  const { fontFamily, ...colours } = args
  const style: Partial<NewsletterEmailStyle> = Object.fromEntries(
    Object.entries(colours).filter(([, value]) => value !== undefined),
  )
  if (fontFamily === undefined) return style
  const font = findNewsletterFont(fontFamily)
    ?? newsletterFonts().find((entry) => entry.family.toLowerCase() === fontFamily.toLowerCase())
  if (!font) throw new Refusal(`"${fontFamily}" is not a Google Fonts family.`)
  return { ...style, fontFamily: font.family }
}

const TEXT_ALIGN = /<p\b[^>]*>/gi

/** A block's changed settings as the email stores them: a Text block's words and place become its rich text. */
const changesOf = (
  args: unknown,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): { id: string; props: Record<string, unknown> } => {
  const { id, ...named } = parse(ARGS.email_update_block, args)
  const entry = findNewsletterBlock(state.document, id)
  // The apply says which blocks there are; this only needs the kind to read the settings by.
  if (!entry) return { id, props: {} }
  const schema = CHANGES[entry.type]
  const parsed = schema.safeParse(named)
  if (!parsed.success) {
    throw new Refusal(`${issuesOf(parsed.error)}. A ${entry.type} block takes: ${Object.keys(schema.shape).join(', ') || 'nothing'}.`)
  }
  const changes = Object.fromEntries(Object.entries(parsed.data).filter(([, value]) => value !== undefined))
  if (Object.keys(changes).length === 0) throw new Refusal('Name at least one setting to change.')
  if (entry.type === 'Picture' && typeof changes['pictureId'] === 'string') vetPicture(changes['pictureId'], state, context)
  if (entry.type !== 'Text') return { id, props: changes }
  const align = AlignSchema.optional().parse(changes['align']) ?? newsletterRichTextAlign(entry.props.html) ?? 'left'
  const html = typeof changes['text'] === 'string'
    ? newsletterMarkupToHtml(changes['text'], align)
    : entry.props.html.replace(TEXT_ALIGN, align === 'left' ? '<p>' : `<p style="text-align: ${align}">`)
  return { id, props: { html } }
}

const idsOf = (blocks: readonly NewsletterBlock[]): string =>
  blocks.map((entry) => (entry.type === 'Columns'
    ? `${entry.props.id} (Columns: left ${entry.props.left.map((child) => child.props.id).join(', ') || 'empty'}; `
      + `right ${entry.props.right.map((child) => child.props.id).join(', ') || 'empty'})`
    : `${entry.props.id} (${entry.type})`)).join(', ')

const resolve = (
  name: NewsletterDesignerToolName,
  args: unknown,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): { operation: NewsletterDesignerOperation; note: string } => {
  switch (name) {
    case 'email_set': {
      const parsed = parse(ARGS.email_set, args)
      const content = parsed.blocks.map((block) => blockOf(block, state, context))
      const style = parsed.style ? styleOf(parsed.style) : undefined
      return {
        operation: { op: 'set', content, ...(style && Object.keys(style).length > 0 ? { style } : {}) },
        note: `The email is replaced. Its blocks: ${idsOf(content) || 'none'}.`,
      }
    }
    case 'email_insert_block': {
      const { block: authored, ...place } = parse(ARGS.email_insert_block, args)
      const block = blockOf(authored, state, context)
      return { operation: { op: 'insert', block, place: placeOf(place) }, note: `Added as ${idsOf([block])}.` }
    }
    case 'email_update_block': {
      const { id, props } = changesOf(args, state, context)
      return { operation: { op: 'update', id, props }, note: 'Changed.' }
    }
    case 'email_move_block': {
      const { id, ...place } = parse(ARGS.email_move_block, args)
      return { operation: { op: 'move', id, place: placeOf(place) }, note: 'Moved.' }
    }
    case 'email_remove_block':
      return { operation: { op: 'remove', id: parse(ARGS.email_remove_block, args).id }, note: 'Removed.' }
    case 'email_set_style': {
      const style = styleOf(parse(ARGS.email_set_style, args))
      if (Object.keys(style).length === 0) throw new Refusal('Name the font or a colour to change.')
      return { operation: { op: 'style', style }, note: 'The style is changed.' }
    }
    case 'email_set_subject': {
      const { subject, previewText } = parse(ARGS.email_set_subject, args)
      if (subject === undefined && previewText === undefined) throw new Refusal('Name the subject or the preview text.')
      return {
        operation: {
          op: 'meta', ...(subject === undefined ? {} : { subject }), ...(previewText === undefined ? {} : { previewText }),
        },
        note: 'Changed.',
      }
    }
  }
}

/** One tool call as the operation it asks for, or why its arguments are refused. */
export const resolveNewsletterDesignerCall = (
  name: string,
  args: unknown,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): NewsletterDesignerResolved => {
  if (!isNewsletterDesignerTool(name)) {
    return { ok: false, reason: `There is no tool "${name}". The tools are: ${NEWSLETTER_DESIGNER_TOOL_NAMES.join(', ')}.` }
  }
  try {
    return { ok: true, ...resolve(name, args, state, context) }
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message }
    throw error
  }
}

/**
 * One tool call resolved and made on a copy of the email: what the server
 * does with every call, so its answer to the model is whether the change can
 * be made, and the operation it hands the browser is one that could.
 */
export const runNewsletterDesignerCall = (
  name: string,
  args: unknown,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
):
  | { ok: true; state: NewsletterDesignerState; operation: NewsletterDesignerOperation; note: string }
  | { ok: false; reason: string } => {
  const resolved = resolveNewsletterDesignerCall(name, args, state, context)
  if (!resolved.ok) return resolved
  const applied = applyNewsletterDesignerOperation(state, resolved.operation)
  if (!applied.ok) return applied
  return { ok: true, state: applied.state, operation: resolved.operation, note: resolved.note }
}

// ─── The request ───────────────────────────────────────────────────────────

/** What one turn of the designer's chat carries: the conversation and the email as it is on the canvas. */
export const NewsletterDesignerChatRequestSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().max(20_000),
  }).strict()).max(200),
  document: NewsletterEmailDocumentSchema,
  subject: z.string().max(NEWSLETTER_LIMITS.subjectCharacters),
  previewText: z.string().max(NEWSLETTER_LIMITS.previewTextCharacters),
  /** The team's pictures the designer may place, by Documents page id. */
  pictures: z.array(z.object({ id: z.string().uuid(), name: z.string().max(300) }).strict()).max(200).default([]),
  /**
   * Changes of the last turn the canvas could not make — the person edited the
   * email while the designer worked — in the words the model reads.
   */
  notApplied: z.array(z.string().max(500)).max(20).default([]),
}).strict()
export type NewsletterDesignerChatRequest = z.input<typeof NewsletterDesignerChatRequestSchema>
