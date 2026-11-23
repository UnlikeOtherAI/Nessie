import { z } from 'zod'

import { UiLanguageSchema } from './identity.js'
import { NEWSLETTER_LIMITS } from './newsletter.js'
import {
  AlignSchema,
  CHANGES,
  NewsletterAuthoredBlockSchema,
  StyleArgsSchema,
  type AuthoredCard,
  type AuthoredColumns,
  type AuthoredLeaf,
  type NewsletterAuthoredBlock,
} from './newsletter-designer-authored.js'
import { checkWrittenBlocks, newsletterIssuesOf as issuesOf } from './newsletter-designer-forgiving.js'
import { newsletterHtmlToMarkup, newsletterMarkupToHtml, newsletterRichTextAlign } from './newsletter-designer-markup.js'
import {
  NewsletterDesignerIntoSchema,
  applyNewsletterDesignerOperation,
  type NewsletterDesignerOperation,
  type NewsletterDesignerPlace,
  type NewsletterDesignerState,
  type NewsletterStylePatch,
} from './newsletter-designer-operations.js'
import {
  NEWSLETTER_COLUMN_SIDES,
  NEWSLETTER_DEFAULT_STYLE,
  NewsletterEmailDocumentSchema,
  newsletterColumnSides,
  type NewsletterBlock,
  type NewsletterBlockType,
  type NewsletterCardBlock,
  type NewsletterColumnChild,
  type NewsletterColumnsBlock,
  type NewsletterEmailStyle,
  type NewsletterLeafBlock,
  type NewsletterSectionChild,
} from './newsletter-email.js'
import { auditNewsletterContrast, type NewsletterContrastIssue } from './newsletter-email-audit.js'
import { newNewsletterBlockId } from './newsletter-email-fresh.js'
import { newsletterBlockPictures, newsletterPictureIds } from './newsletter-email-read.js'
import { findNewsletterBlock } from './newsletter-email-edit.js'
import { findNewsletterFont, newsletterFonts } from './newsletter-fonts.js'

export {
  NEWSLETTER_DESIGNER_LINK_RULE,
  NewsletterAuthoredBlockSchema,
  type NewsletterAuthoredBlock,
  type NewsletterAuthoredBlockInput,
  type NewsletterAuthoredCardInput,
  type NewsletterAuthoredColumnInput,
  type NewsletterAuthoredColumnsInput,
  type NewsletterAuthoredLeafInput,
  type NewsletterAuthoredSectionInput,
} from './newsletter-designer-authored.js'


/**
 * The newsletter designer's whole vocabulary (docs/standards/newsletter.md →
 * "Agents"): seven tools that edit the email open on the canvas, and what a
 * call's arguments must be. A model writes a block in a compact form — its
 * kind and its settings, a Text block's words as markup — and
 * `resolveNewsletterDesignerCall` turns one call into the checked operation
 * the browser applies. Nothing here saves: the builder's own save does.
 */

const BlockRefSchema = z.string().min(1).max(80)

const PlaceShape = {
  before: BlockRefSchema.optional(),
  after: BlockRefSchema.optional(),
  into: NewsletterDesignerIntoSchema.optional(),
}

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

// ─── What the model is shown ───────────────────────────────────────────────

type ViewBlock = { id: string; type: NewsletterBlockType } & Record<string, unknown>

const viewOf = (entry: NewsletterBlock): ViewBlock => {
  if (entry.type === 'Text') {
    const { html, id, ...settings } = entry.props
    const align = newsletterRichTextAlign(html)
    return {
      id, type: entry.type, text: newsletterHtmlToMarkup(html), ...(align && align !== 'left' ? { align } : {}), ...settings,
    }
  }
  if (entry.type === 'Columns') {
    const settings = Object.fromEntries(Object.entries(entry.props)
      .filter(([key]) => key !== 'id' && !(NEWSLETTER_COLUMN_SIDES as readonly string[]).includes(key)))
    return {
      id: entry.props.id, type: entry.type, ...settings,
      ...Object.fromEntries(newsletterColumnSides(entry.props.layout)
        .map((side) => [side, entry.props[side].map(viewOf)])),
    }
  }
  if (entry.type === 'Section' || entry.type === 'Card') {
    const { blocks, id, ...settings } = entry.props
    return { id, type: entry.type, ...settings, blocks: blocks.map(viewOf) }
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
  return {
    subject: state.subject,
    previewText: state.previewText,
    style: { ...state.document.root.props },
    blocks: state.document.content.map(viewOf),
  }
}

// ─── One call, checked ─────────────────────────────────────────────────────

export type NewsletterDesignerContext = {
  /** The pictures the designer may place: the team's folder as the request listed it. */
  pictureIds: ReadonlySet<string>
  /** A caller that has vetted its pictures itself: a design placing a team's own. */
  anyPicture?: boolean
  /** A new block's id; the contract's own generator unless a test says otherwise. */
  newId?: (type: NewsletterBlockType) => string
}

export type NewsletterDesignerResolved =
  /** `note` is what the model is told: the ids it will need next. */
  | { ok: true; operation: NewsletterDesignerOperation; note: string }
  | { ok: false; reason: string }

class Refusal extends Error {}

const parse = <Schema extends z.ZodTypeAny>(schema: Schema, value: unknown): z.infer<Schema> => {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new Refusal(issuesOf(parsed.error))
  return parsed.data as z.infer<Schema>
}

/** A call that writes blocks, read forgivingly; what it left out is said after the call's own note. */
const written = <Schema extends z.ZodTypeAny>(
  schema: Schema,
  args: unknown,
): { data: z.infer<Schema>; left: string } => {
  const leftOut: string[] = []
  const checked = checkWrittenBlocks(schema, args, leftOut)
  if (!checked.ok) throw new Refusal(checked.reason)
  if (leftOut.length === 0) return { data: checked.data, left: '' }
  const subject = leftOut.some((entry) => /\b(subject|previewText)\b.* at the call itself$/.test(entry))
  return {
    data: checked.data,
    left: `\nLeft out, because they are not settings there: ${leftOut.join('; ')}.`
      + (subject ? ' The subject and preview text are set with email_set_subject.' : ''),
  }
}

/** A picture the designer names is one it was shown, or one the email already shows. */
const vetPicture = (pictureId: string | null, state: NewsletterDesignerState, context: NewsletterDesignerContext) => {
  if (pictureId === null || context.anyPicture || context.pictureIds.has(pictureId)) return
  if (newsletterPictureIds(state.document).includes(pictureId)) return
  throw new Refusal(`"${pictureId}" is not one of the pictures listed. Use a listed id, or leave pictureId out.`)
}

/** Every picture a new block names is one the designer may place. */
const vetPictures = (block: NewsletterBlock, state: NewsletterDesignerState, context: NewsletterDesignerContext) => {
  for (const picture of newsletterBlockPictures(block)) vetPicture(picture.pictureId, state, context)
}

/** Settings without the ones nobody chose: a stored block leaves those out. */
const defined = <Settings extends Record<string, unknown>>(settings: Settings): Settings =>
  Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)) as Settings

const leafOf = (
  authored: AuthoredLeaf,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): NewsletterLeafBlock => {
  const id = (context.newId ?? newNewsletterBlockId)(authored.type)
  if (authored.type === 'Text') {
    const { align, text, type, ...settings } = authored
    return { type, props: { ...defined(settings), html: newsletterMarkupToHtml(text, align), id } }
  }
  // A written block was parsed against its kind's own settings, so they are that kind's.
  const { type, ...settings } = authored
  const block = { type, props: { ...defined(settings), id } } as NewsletterLeafBlock
  vetPictures(block, state, context)
  return block
}

const cardOf = (
  authored: AuthoredCard,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): NewsletterCardBlock => {
  const { blocks, type, ...settings } = authored
  return {
    type,
    props: {
      ...defined(settings),
      blocks: blocks.map((child) => leafOf(child, state, context)),
      id: (context.newId ?? newNewsletterBlockId)(type),
    },
  } as NewsletterCardBlock
}

const columnsOf = (
  authored: AuthoredColumns,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): NewsletterColumnsBlock => {
  const { left, middle, middleRight, right, type, ...settings } = authored
  const held = (side: ReadonlyArray<AuthoredCard | AuthoredLeaf>): NewsletterColumnChild[] =>
    side.map((child) => (child.type === 'Card' ? cardOf(child, state, context) : leafOf(child, state, context)))
  return {
    type,
    props: {
      ...defined(settings),
      id: (context.newId ?? newNewsletterBlockId)(type),
      left: held(left), middle: held(middle), middleRight: held(middleRight), right: held(right),
    },
  } as NewsletterColumnsBlock
}

const blockOf = (
  authored: NewsletterAuthoredBlock,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): NewsletterBlock => {
  if (authored.type === 'Columns') return columnsOf(authored, state, context)
  if (authored.type === 'Card') return cardOf(authored, state, context)
  if (authored.type !== 'Section') return leafOf(authored, state, context)
  const { blocks, type, ...settings } = authored
  return {
    type,
    props: {
      ...defined(settings),
      id: (context.newId ?? newNewsletterBlockId)(type),
      blocks: blocks.map((child): NewsletterSectionChild => (child.type === 'Columns' ? columnsOf(child, state, context)
        : child.type === 'Card' ? cardOf(child, state, context) : leafOf(child, state, context))),
    },
  } as NewsletterBlock
}

/**
 * Blocks written in the designer's form as the email stores them: ids
 * assigned, a Text block's markup made rich text. A design is written in
 * this form (`newsletter-design.ts`); its pictures are its caller's to vet.
 */
export const newsletterBlocksFromAuthored = (
  authored: readonly NewsletterAuthoredBlock[],
  newId?: (type: NewsletterBlockType) => string,
): NewsletterBlock[] => {
  const context: NewsletterDesignerContext = { anyPicture: true, pictureIds: new Set(), ...(newId ? { newId } : {}) }
  const state: NewsletterDesignerState = { document: { content: [], root: { props: NEWSLETTER_DEFAULT_STYLE } }, previewText: '', subject: '' }
  return authored.map((block) => blockOf(block, state, context))
}

const placeOf = (args: { before?: string | undefined; after?: string | undefined
  into?: z.infer<typeof NewsletterDesignerIntoSchema> | undefined }): NewsletterDesignerPlace => {
  const named = [args.before, args.after, args.into].filter((value) => value !== undefined).length
  if (named > 1) throw new Refusal('Name one place: before, after or into.')
  if (args.before !== undefined) return { before: args.before }
  if (args.after !== undefined) return { after: args.after }
  if (args.into !== undefined) {
    return { into: { block: args.into.block, ...(args.into.side ? { side: args.into.side } : {}) } }
  }
  return { at: 'end' }
}

/** A family by its name however it is cased: the catalogue's own spelling is what the email stores. */
const familyOf = (name: string): string => {
  const font = findNewsletterFont(name)
    ?? newsletterFonts().find((entry) => entry.family.toLowerCase() === name.toLowerCase())
  if (!font) throw new Refusal(`"${name}" is not a Google Fonts family.`)
  return font.family
}

const styleOf = (args: z.infer<typeof StyleArgsSchema>): NewsletterStylePatch => {
  const { fontFamily, headingFontFamily, ...rest } = args
  const style: NewsletterStylePatch = Object.fromEntries(Object.entries(rest)
    .filter(([, value]) => value !== undefined))
  if (fontFamily !== undefined) style.fontFamily = familyOf(fontFamily)
  if (headingFontFamily !== undefined) {
    style.headingFontFamily = headingFontFamily === null ? null : familyOf(headingFontFamily)
  }
  return style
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
  // The pictures a change names are vetted as the block's would be.
  vetPictures({ ...entry, props: { ...entry.props, ...changes } } as NewsletterBlock, state, context)
  if (entry.type !== 'Text') return { id, props: changes }
  const { align: at, text, ...settings } = changes
  if (at === undefined && text === undefined) return { id, props: settings }
  const align = AlignSchema.optional().parse(at) ?? newsletterRichTextAlign(entry.props.html) ?? 'left'
  const html = typeof text === 'string'
    ? newsletterMarkupToHtml(text, align)
    : entry.props.html.replace(TEXT_ALIGN, align === 'left' ? '<p>' : `<p style="text-align: ${align}">`)
  return { id, props: { ...settings, html } }
}

const idsOf = (blocks: readonly NewsletterBlock[]): string =>
  blocks.map((entry) => {
    if (entry.type === 'Section' || entry.type === 'Card') {
      return `${entry.props.id} (${entry.type}: ${idsOf(entry.props.blocks) || 'empty'})`
    }
    if (entry.type !== 'Columns') return `${entry.props.id} (${entry.type})`
    const columns = newsletterColumnSides(entry.props.layout)
      .map((side) => `${side} ${idsOf(entry.props[side]) || 'empty'}`)
    return `${entry.props.id} (Columns: ${columns.join('; ')})`
  }).join(', ')

const resolve = (
  name: NewsletterDesignerToolName,
  args: unknown,
  state: NewsletterDesignerState,
  context: NewsletterDesignerContext,
): { operation: NewsletterDesignerOperation; note: string } => {
  switch (name) {
    case 'email_set': {
      const { data: parsed, left } = written(ARGS.email_set, args)
      const content = parsed.blocks.map((block) => blockOf(block, state, context))
      const style = parsed.style ? styleOf(parsed.style) : undefined
      return {
        operation: { op: 'set', content, ...(style && Object.keys(style).length > 0 ? { style } : {}) },
        note: `The email is replaced. Its blocks: ${idsOf(content) || 'none'}.${left}`,
      }
    }
    case 'email_insert_block': {
      const { data: { block: authored, ...place }, left } = written(ARGS.email_insert_block, args)
      const block = blockOf(authored, state, context)
      return { operation: { op: 'insert', block, place: placeOf(place) }, note: `Added as ${idsOf([block])}.${left}` }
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
      if (Object.keys(style).length === 0) throw new Refusal('Name the font, a colour or the button shape to change.')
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

const READABILITY_SHOWN = 6
const issueKey = (issue: NewsletterContrastIssue): string =>
  `${issue.blockId}/${issue.what}/${issue.foreground}/${issue.background}`

/**
 * What a change made hard to read, said to the model that made it so it can
 * put it right in the same turn: only pairs the change brought, never ones
 * the email already had, so a person's own choice of colours is not argued
 * with on every call.
 */
const readabilityNote = (before: NewsletterDesignerState, after: NewsletterDesignerState): string => {
  const had = new Set(auditNewsletterContrast(before.document).map(issueKey))
  const brought = auditNewsletterContrast(after.document).filter((issue) => !had.has(issueKey(issue)))
  if (brought.length === 0) return ''
  const lines = brought.slice(0, READABILITY_SHOWN).map((issue) =>
    `- ${issue.blockId}: its ${issue.what} is ${issue.foreground} on ${issue.background}, ${issue.ratio.toFixed(1)}:1 `
    + `where ${issue.needed}:1 is needed`)
  const more = brought.length > READABILITY_SHOWN ? `\n- and ${brought.length - READABILITY_SHOWN} more` : ''
  return `\nHard to read now, so change these colours (a block's own color, a background, or the style):\n${lines.join('\n')}${more}`
}

/**
 * One tool call resolved and made on a copy of the email: what the server
 * does with every call, so its answer to the model is whether the change can
 * be made, and the operation it hands the browser is one that could. The
 * answer also names what the change made hard to read.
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
  return {
    ok: true, state: applied.state, operation: resolved.operation,
    note: `${resolved.note}${readabilityNote(state, applied.state)}`,
  }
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
  /** The language the person reads the admin in: what a design's words are written in when nobody names one. */
  language: UiLanguageSchema.optional(),
}).strict()
export type NewsletterDesignerChatRequest = z.input<typeof NewsletterDesignerChatRequestSchema>
