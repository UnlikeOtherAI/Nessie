import { z } from 'zod'

import { NEWSLETTER_LIMITS } from './newsletter.js'
import {
  NEWSLETTER_COLUMN_SIDES,
  NewsletterBlockSchema,
  NewsletterEmailDocumentSchema,
  NewsletterEmailStyleSchema,
  findNewsletterBlock,
  insertNewsletterBlock,
  locateNewsletterBlock,
  moveNewsletterBlock,
  newsletterBlocks,
  removeNewsletterBlock,
  updateNewsletterBlock,
  updateNewsletterStyle,
  type NewsletterEmailDocument,
  type NewsletterSlot,
} from './newsletter-email.js'

/**
 * One change the newsletter designer makes to the open email
 * (docs/standards/newsletter.md → "Agents"), in the form the server has
 * already checked: ids assigned, markup converted, addresses and pictures
 * vetted. The server applies it to its own copy to know it can be made, and
 * the browser applies the same operation with the same function to the email
 * on the canvas — so what the model is told happened is what the person sees.
 */

const BlockRefSchema = z.string().min(1).max(80)

/** Where a block goes: beside a block that is there, at the end of one side of a Two columns block, or last. */
export const NewsletterDesignerPlaceSchema = z.union([
  z.object({ before: BlockRefSchema }).strict(),
  z.object({ after: BlockRefSchema }).strict(),
  z.object({ into: z.object({ columns: BlockRefSchema, side: z.enum(NEWSLETTER_COLUMN_SIDES) }).strict() }).strict(),
  z.object({ at: z.literal('end') }).strict(),
])
export type NewsletterDesignerPlace = z.infer<typeof NewsletterDesignerPlaceSchema>

const MetaShape = {
  previewText: z.string().max(NEWSLETTER_LIMITS.previewTextCharacters).optional(),
  subject: z.string().max(NEWSLETTER_LIMITS.subjectCharacters).optional(),
}

export const NewsletterDesignerOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('set'), content: z.array(NewsletterBlockSchema), style: NewsletterEmailStyleSchema.partial().optional(),
  }).strict(),
  z.object({ op: z.literal('insert'), block: NewsletterBlockSchema, place: NewsletterDesignerPlaceSchema }).strict(),
  z.object({ op: z.literal('update'), id: BlockRefSchema, props: z.record(z.unknown()) }).strict(),
  z.object({ op: z.literal('move'), id: BlockRefSchema, place: NewsletterDesignerPlaceSchema }).strict(),
  z.object({ op: z.literal('remove'), id: BlockRefSchema }).strict(),
  z.object({ op: z.literal('style'), style: NewsletterEmailStyleSchema.partial() }).strict(),
  z.object({ op: z.literal('meta'), ...MetaShape }).strict(),
])
export type NewsletterDesignerOperation = z.infer<typeof NewsletterDesignerOperationSchema>

/** What the designer edits: the email, and the two lines a recipient reads before opening it. */
export type NewsletterDesignerState = {
  document: NewsletterEmailDocument
  previewText: string
  subject: string
}

export type NewsletterDesignerApplied =
  | { ok: true; state: NewsletterDesignerState }
  /** Why it could not be made, in words the model reads to correct itself. */
  | { ok: false; reason: string }

const refuse = (reason: string): NewsletterDesignerApplied => ({ ok: false, reason })

const blockIds = (document: NewsletterEmailDocument): string =>
  newsletterBlocks(document).map((entry) => entry.props.id).join(', ') || '(none)'

const noBlock = (document: NewsletterEmailDocument, id: string): string =>
  `There is no block "${id}". The blocks are: ${blockIds(document)}.`

/** The slot and index a place names in the email as it is now, or why it names none. */
const targetOf = (
  document: NewsletterEmailDocument,
  place: NewsletterDesignerPlace,
): { index: number; slot: NewsletterSlot } | string => {
  if ('at' in place) return { index: document.content.length, slot: { container: 'root' } }
  if ('into' in place) {
    const columns = findNewsletterBlock(document, place.into.columns)
    if (!columns) return noBlock(document, place.into.columns)
    if (columns.type !== 'Columns') return `Block "${place.into.columns}" is a ${columns.type}, not a Columns block.`
    return {
      index: columns.props[place.into.side].length,
      slot: { container: 'column', id: columns.props.id, side: place.into.side },
    }
  }
  const beside = 'before' in place ? place.before : place.after
  const where = locateNewsletterBlock(document, beside)
  if (!where) return noBlock(document, beside)
  return { index: where.index + ('after' in place ? 1 : 0), slot: where.slot }
}

const NESTED = 'A Columns block cannot go inside another Columns block.'

const edit = (
  document: NewsletterEmailDocument,
  operation: Exclude<NewsletterDesignerOperation, { op: 'meta' }>,
): NewsletterEmailDocument | string => {
  switch (operation.op) {
    case 'set': return {
      content: operation.content,
      root: { props: { ...document.root.props, ...operation.style } },
    }
    case 'style': return updateNewsletterStyle(document, operation.style)
    case 'remove': return findNewsletterBlock(document, operation.id)
      ? removeNewsletterBlock(document, operation.id)
      : noBlock(document, operation.id)
    case 'update': return findNewsletterBlock(document, operation.id)
      ? updateNewsletterBlock(document, operation.id, operation.props)
      : noBlock(document, operation.id)
    case 'insert': {
      if (findNewsletterBlock(document, operation.block.props.id)) {
        return `A block "${operation.block.props.id}" is already in the email.`
      }
      const target = targetOf(document, operation.place)
      if (typeof target === 'string') return target
      if (target.slot.container === 'column' && operation.block.type === 'Columns') return NESTED
      return insertNewsletterBlock(document, operation.block, target)
    }
    case 'move': {
      const moved = findNewsletterBlock(document, operation.id)
      if (!moved) return noBlock(document, operation.id)
      const target = targetOf(document, operation.place)
      if (typeof target === 'string') return target
      if (target.slot.container === 'column' && target.slot.id === operation.id) {
        return 'A block cannot be moved into itself.'
      }
      if (target.slot.container === 'column' && moved.type === 'Columns') return NESTED
      return moveNewsletterBlock(document, operation.id, target)
    }
  }
}

/**
 * The state after one operation, or why it cannot be made. Pure: the server
 * and the browser both call it, each on its own copy of the email.
 */
export const applyNewsletterDesignerOperation = (
  state: NewsletterDesignerState,
  operation: NewsletterDesignerOperation,
): NewsletterDesignerApplied => {
  if (operation.op === 'meta') {
    return {
      ok: true,
      state: {
        ...state,
        ...(operation.subject === undefined ? {} : { subject: operation.subject }),
        ...(operation.previewText === undefined ? {} : { previewText: operation.previewText }),
      },
    }
  }
  const edited = edit(state.document, operation)
  if (typeof edited === 'string') return refuse(edited)
  // An email past its limits is refused whole, never trimmed. The email handed
  // back is the edited one, not the parse's copy: the canvas keeps what it holds.
  const checked = NewsletterEmailDocumentSchema.safeParse(edited)
  if (!checked.success) return refuse(checked.error.issues[0]?.message ?? 'The email would not be valid.')
  return { ok: true, state: { ...state, document: edited } }
}
