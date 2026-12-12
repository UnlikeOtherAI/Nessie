import {
  NEWSLETTER_LIMITS,
  NEWSLETTER_RICH_TEXT,
  NewsletterEmailDocumentSchema,
  type NewsletterBlock,
  type NewsletterEmailDocument,
} from '@nessie/schemas'
import sanitizeHtml from 'sanitize-html'

import { NewsletterError } from './newsletter-errors.js'

/**
 * What an email is reduced to before it is stored (docs/standards/newsletter.md
 * → "The email"). A Text block's rich text comes from a browser's editor or an
 * agent's tool, and is shown again on the next person's canvas and in every
 * recipient's inbox, so it is cut down to `NEWSLETTER_RICH_TEXT` here, once, on
 * the way in. The allowlist is that constant and nothing else: a tag the
 * contract adds is allowed here the day it is added.
 *
 * A real HTML parser decides what a tag is (`sanitize-html`), for the reason
 * the mail reader's sanitiser gives: a pattern reads markup one way and a mail
 * app another, and the difference is the sender's to exploit.
 */

const literal = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A style's allowed values, matched whole: `center`, never `center; position:fixed`. */
const exactly = (values: readonly string[]): RegExp[] =>
  values.map((value) => new RegExp(`^${literal(value)}$`, 'i'))

const RICH_TEXT: sanitizeHtml.IOptions = {
  allowedTags: [...NEWSLETTER_RICH_TEXT.tags],
  allowedAttributes: Object.fromEntries(
    Object.entries(NEWSLETTER_RICH_TEXT.attributes).map(([tag, names]) => [tag, [...names]]),
  ),
  allowedStyles: Object.fromEntries(
    Object.entries(NEWSLETTER_RICH_TEXT.styles).map(([tag, properties]) => [
      tag,
      Object.fromEntries(Object.entries(properties).map(([property, values]) => [property, exactly(values)])),
    ]),
  ),
  allowedSchemes: [...NEWSLETTER_RICH_TEXT.schemes],
  // The list above is the whole policy: no tag has schemes of its own, and
  // `//host/path` would take whatever scheme the page reading it has.
  allowedSchemesByTag: {},
  allowProtocolRelative: false,
}

export const sanitizeNewsletterRichText = (html: string): string => sanitizeHtml(html, RICH_TEXT)

const isBlock = (value: unknown): value is NewsletterBlock =>
  typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'
  && typeof (value as { props?: unknown }).props === 'object' && (value as { props?: unknown }).props !== null

/**
 * A block with its own rich text reduced, and that of every block it holds:
 * the walk follows any list of blocks among its settings — a Section's and a
 * Card's, each of a Columns block's places — so a place the contract adds is
 * walked the day it is added, and no Text block is reached only by name.
 */
const sanitizeBlock = (block: NewsletterBlock): NewsletterBlock => {
  if (block.type === 'Text') {
    return { ...block, props: { ...block.props, html: sanitizeNewsletterRichText(block.props.html) } }
  }
  const held = Object.entries(block.props).filter((entry): entry is [string, NewsletterBlock[]] =>
    Array.isArray(entry[1]) && entry[1].length > 0 && entry[1].every(isBlock))
  if (held.length === 0) return block
  return {
    ...block,
    props: { ...block.props, ...Object.fromEntries(held.map(([key, list]) => [key, list.map(sanitizeBlock)])) },
  } as NewsletterBlock
}

/** The same email with every Text block's rich text reduced to what the contract allows. */
export const sanitizeNewsletterDocument = (document: NewsletterEmailDocument): NewsletterEmailDocument => ({
  ...document,
  content: document.content.map(sanitizeBlock),
})

const refuse = (message: string): never => {
  throw new NewsletterError('VALIDATION_ERROR', message)
}

/**
 * An email as it may be stored: parsed, reduced, and inside the limits. Every
 * write comes through here — a new campaign's start, a content write, a saved
 * template, a copy of another campaign — so no stored email skipped it.
 */
export const prepareNewsletterContent = (input: unknown): NewsletterEmailDocument => {
  const parsed = NewsletterEmailDocumentSchema.safeParse(input)
  if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? 'The email is not valid.')
  // Parsed again after the reduction: escaping a bare `&` or `<` lengthens a
  // Text block, and one already at its limit must not slip past it.
  const reduced = NewsletterEmailDocumentSchema.safeParse(sanitizeNewsletterDocument(parsed.data))
  if (!reduced.success) return refuse(reduced.error.issues[0]?.message ?? 'The email is not valid.')
  if (Buffer.byteLength(JSON.stringify(reduced.data), 'utf8') > NEWSLETTER_LIMITS.contentBytes) {
    return refuse('The email is too large to store.')
  }
  return reduced.data
}
