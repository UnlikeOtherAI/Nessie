import {
  NEWSLETTER_EMAIL_METRICS as M,
  newsletterHtmlToText,
  type NewsletterAlign,
  type NewsletterEmailStyle,
} from './newsletter-email.js'
import type { UiLanguage } from './identity.js'
import type {
  EmailCanvasButton, EmailCanvasEdit, EmailCanvasParagraph, EmailCanvasPicture, EmailCanvasRun, EmailCanvasText,
} from './newsletter-email-canvas-model.js'
import type { NewsletterPictureRef } from './newsletter-email-primitives.js'
import {
  newsletterButtonLook, newsletterLinkColor, newsletterQuietColor, newsletterSurfaceTextColor,
} from './newsletter-email-look.js'
import { NEWSLETTER_STOCK_SLOTS, parseNewsletterStockId } from './newsletter-stock.js'

/** What more than one block of the phone's canvas is made of; the sent email's are in `newsletter-email-draw.ts`. */

/** Where a block sits: the surface under it, the text colour it inherits there and the room it has. */
export type CanvasAt = {
  available: number
  /** The place has no margins of its own, so a picture meets its edges. */
  flush: boolean
  language: UiLanguage
  logo: boolean
  style: NewsletterEmailStyle
  surface: string
  teamName: string
  text: string
}

export const canvasOn = (at: CanvasAt, surface: string | null | undefined): CanvasAt =>
  (surface ? { ...at, surface, text: newsletterSurfaceTextColor(at.style, surface) } : at)

export const canvasQuiet = (at: CanvasAt): string => newsletterQuietColor(at.text, at.surface)

type Words = Partial<Omit<EmailCanvasText, 'kind' | 'paragraphs'>>

export const canvasWords = (paragraphs: EmailCanvasParagraph[], at: CanvasAt, look: Words): EmailCanvasText => ({
  align: 'left', color: at.text, face: 'body', kind: 'text', letterSpacing: 0, lineHeight: M.text.lineHeight, paragraphs,
  size: M.text.fontSize, uppercase: false, weight: 400, ...look,
})

/** One paragraph of runs, set as a whole. */
export const canvasRuns = (runs: EmailCanvasRun[], at: CanvasAt, look: Words = {}): EmailCanvasText =>
  canvasWords([{ before: 0, indent: 0, runs }], at, look)

/** Plain words: a line break where the person pressed Enter. */
export const canvasLine = (text: string, at: CanvasAt, look: Words = {}): EmailCanvasText =>
  canvasRuns([{ text: look.edit ? text : text.trim().replaceAll('\r\n', '\n') }], at, look)

export const canvasEdit = (field: string, limit: number, rich = false): EmailCanvasEdit => ({ field, limit, rich })

const PARAGRAPH_GAP = 12
const LIST_INDENT = 24
const LIST_GAP = 4

/**
 * A Text block's rich text as paragraphs: the spaces, indents and links
 * `newsletterRichTextHtml` writes on each tag. The markup is the reduced kind
 * the server stores (`NEWSLETTER_RICH_TEXT`); anything else is read as words.
 */
export const canvasRichText = (html: string, at: CanvasAt): EmailCanvasParagraph[] => {
  const link = newsletterLinkColor(at.style, at.surface)
  const paragraphs: EmailCanvasParagraph[] = []
  const lists: Array<{ count: number; ordered: boolean }> = []
  const open = { em: 0, s: 0, strong: 0, u: 0 }
  const place = { link: false, marker: '', quotes: 0 }
  let current: EmailCanvasParagraph | null = null
  const start = (before: number, align?: EmailCanvasParagraph['align']) => {
    const marker = place.marker
    place.marker = ''
    // An item follows the one before it closely; the first keeps the list's own space above.
    const above = marker && (lists.at(-1)?.count ?? 0) > 1 ? LIST_GAP : before
    current = {
      ...(align ? { align } : {}), before: paragraphs.length === 0 ? 0 : above,
      indent: lists.length * LIST_INDENT + place.quotes * PARAGRAPH_GAP,
      ...(marker ? { marker } : {}), ...(place.quotes > 0 ? { quote: true } : {}), runs: [],
    }
    paragraphs.push(current)
    return current
  }
  const write = (text: string) => {
    if (!text) return
    const into = current ?? start(PARAGRAPH_GAP)
    into.runs.push({
      ...(place.link ? { color: link } : {}), ...(open.em > 0 ? { italic: true } : {}),
      ...(open.s > 0 ? { strike: true } : {}),
      text, ...(open.u > 0 || place.link ? { underline: true } : {}), ...(open.strong > 0 ? { weight: 700 } : {}),
    })
  }
  for (const [whole, closing, tagName, rest] of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|[^<]+|</gi)) {
    const tag = tagName?.toLowerCase()
    const ends = closing === '/'
    switch (tag) {
      case undefined: {
        // Spaces at a run's ends are kept: the words beside it may be another run.
        const words = newsletterHtmlToText(`x${whole.replace(/\s+/g, ' ')}x`).slice(1, -1)
        if (current || words.trim()) write(words)
        break
      }
      case 'p': {
        if (ends) current = null
        else start(PARAGRAPH_GAP, alignOf(rest))
        break
      }
      case 'ul': case 'ol':
        current = null
        if (ends) lists.pop()
        else lists.push({ count: 0, ordered: tag === 'ol' })
        break
      case 'li': {
        current = null
        const list = lists.at(-1)
        if (ends || !list) { place.marker = ''; break }
        list.count += 1
        place.marker = list.ordered ? `${list.count}.` : '•'
        break
      }
      case 'blockquote': current = null; place.quotes = Math.max(0, place.quotes + (ends ? -1 : 1)); break
      case 'br': write('\n'); break
      case 'a': place.link = !ends; break
      case 'strong': case 'em': case 'u': case 's': open[tag] = Math.max(0, open[tag] + (ends ? -1 : 1)); break
      default: break
    }
  }
  // An empty paragraph takes no height in a mail app.
  const written = paragraphs.filter((entry) => entry.runs.some((run) => run.text.length > 0))
  const [first, ...others] = written
  return first ? [{ ...first, before: 0 }, ...others] : [{ before: 0, indent: 0, runs: [] }]
}

const alignOf = (attributes: string | undefined): EmailCanvasParagraph['align'] =>
  /text-align:\s*(left|center|right)/i.exec(attributes ?? '')?.[1]?.toLowerCase() as EmailCanvasParagraph['align']

/** The name of a block's picture for the app to fetch: the team's own, else Nessie's. */
export const canvasSource = (ref: NewsletterPictureRef): string | null =>
  (ref.pictureId ? `picture:${ref.pictureId}` : ref.stockId && parseNewsletterStockId(ref.stockId) ? `stock:${ref.stockId}` : null)

const ratioOf = (ref: NewsletterPictureRef): number | null => {
  const slot = ref.pictureId ? null : parseNewsletterStockId(ref.stockId ?? '')?.slot
  return slot ? NEWSLETTER_STOCK_SLOTS[slot].width / NEWSLETTER_STOCK_SLOTS[slot].height : null
}

export const canvasPicture = (
  ref: NewsletterPictureRef & { alt: string },
  look: Partial<EmailCanvasPicture> = {},
): EmailCanvasPicture => ({
  align: 'left', alt: ref.alt, height: null, kind: 'picture', maxWidth: null, radius: M.pictureRadius, ratio: ratioOf(ref),
  share: 1, source: canvasSource(ref), square: null, ...look,
})

/** A round portrait of a fixed size, or nothing where nobody chose one. */
export const canvasPortrait = (
  ref: NewsletterPictureRef, name: string, size: number, align: NewsletterAlign = 'left',
): EmailCanvasPicture | null =>
  (canvasSource(ref) ? canvasPicture({ ...ref, alt: name }, { align, radius: size / 2, square: size }) : null)

type ButtonProps = Parameters<typeof newsletterButtonLook>[2] & { label: string }

export const canvasButton = (
  props: ButtonProps, at: CanvasAt, align: NewsletterAlign = 'left', edit?: EmailCanvasEdit,
): EmailCanvasButton => {
  const look = newsletterButtonLook(at.style, at.surface, props)
  return {
    align, background: look.background, border: look.border, color: look.color, ...(edit ? { edit } : {}),
    full: look.full,
    kind: 'button', label: props.label, paddingX: look.paddingX, paddingY: look.paddingY, radius: look.radius, size: look.fontSize,
  }
}
