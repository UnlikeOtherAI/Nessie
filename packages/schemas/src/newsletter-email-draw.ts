import type { UiLanguage } from './identity.js'
import { NEWSLETTER_EMAIL_METRICS as M, type NewsletterBlock, type NewsletterEmailStyle } from './newsletter-email.js'
import { newsletterButtonLook, newsletterSurfaceTextColor } from './newsletter-email-look.js'
import type { NewsletterPictureRef } from './newsletter-email-primitives.js'
import { escapeNewsletterHtml as esc } from './newsletter-email-text.js'
import type { NewsletterAlign } from './newsletter-email-vocabulary.js'
import { isNewsletterStockId, newsletterStockPath } from './newsletter-stock.js'

/**
 * What every block's drawing shares (`newsletter-email-render.ts` and the
 * elements'): what the email is being drawn for, where a block sits, and the
 * few pieces of HTML more than one block is made of.
 */

export type NewsletterRenderContext = {
  /**
   * The admin's public origin, where Nessie's own stock pictures and social
   * icons are. Without it a stock picture is left out and a Social block is
   * written as words.
   */
  assetOrigin?: string | null
  /**
   * A family's stylesheet where the reader may not fetch Google's: the
   * admin's own copy, for a preview. Left out, the email links Google Fonts.
   */
  fontStylesheet?: (family: string) => string | null
  language: UiLanguage
  /**
   * What stands in for a Picture block with no picture, or none with a public
   * address: a preview's placeholder. A sent email leaves it out and the block with it.
   */
  missingPictureUrl?: string | null
  /** The team logo's public address, or null when the team has none a mail app can show. */
  logoUrl: string | null
  /** A one-pixel picture whose loading counts an open; null in a preview and a test. */
  openPixelUrl: string | null
  /** A picture's public address by its Documents page id, or null when it has none. */
  pictureUrl: (pictureId: string) => string | null
  postalAddress: string
  previewText: string
  /** A design drawn at a card's size shows the small copies of Nessie's stock pictures. */
  smallStockPictures?: boolean
  /** A preview draws a Social icon whose address is not written yet; a sent email leaves it out. */
  showUnlinkedSocial?: boolean
  subject: string
  teamName: string
  /** The address a link is sent as: the click-counting one, or itself in a preview. */
  trackLink: (url: string) => string
  /** Null in a preview and a test, where the links lead nowhere. */
  unsubscribeAllUrl: string | null
  unsubscribeUrl: string | null
  /**
   * An agent's email to the people who switched its emails on: the footer
   * says so in these words and links only to where the reader switches them
   * off, in place of a mailing list's two unsubscribe links.
   */
  subscriberFooter?: { because: string; stop: string; stopUrl: string }
}

export type NewsletterDraw = {
  context: NewsletterRenderContext
  /** The headings' own family, or null where they are set in the email's. */
  headingStack: string | null
  stack: string
  style: NewsletterEmailStyle
  /** The colour under the block being drawn: the card, a band, a box, a column drawn as a card. */
  surface: string
  /** The text colour the block inherits there. */
  text: string
}

export const NL_TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'

/** The same drawing on another surface, with the text colour that reads on it. */
export const drawOn = (draw: NewsletterDraw, surface: string): NewsletterDraw =>
  ({ ...draw, surface, text: newsletterSurfaceTextColor(draw.style, surface) })

export const isWebLink = (url: string): boolean => /^https?:\/\//i.test(url.trim())

export const trackedLink = (url: string, draw: NewsletterDraw): string =>
  (isWebLink(url) ? draw.context.trackLink(url.trim()) : url.trim())

export const linkHref = (url: string, draw: NewsletterDraw): string => esc(trackedLink(url, draw))

export const alignedCell = (align: NewsletterAlign, inner: string): string =>
  `<table ${NL_TABLE} width="100%"><tr><td align="${align}">${inner}</td></tr></table>`

/** Plain words as HTML, a line break where the person pressed Enter. */
export const htmlLines = (text: string): string => text.trim().split(/\r?\n/).map((line) => esc(line)).join('<br>')

/** The style a heading-like run of words is set in: the headings' family where the email has one. */
export const headingFamily = (draw: NewsletterDraw): string =>
  (draw.headingStack ? `font-family:${esc(draw.headingStack)};` : '')

/**
 * Where a block's picture is: the team's, else Nessie's, else a preview's
 * stand-in; null when it has none. A picture that may be left out — a
 * portrait beside a quotation — takes no stand-in (`standIn: false`).
 */
export const pictureSource = (ref: NewsletterPictureRef, draw: NewsletterDraw, standIn = true): string | null => {
  const { context } = draw
  const stock = ref.stockId && isNewsletterStockId(ref.stockId) && context.assetOrigin
    ? `${context.assetOrigin}${newsletterStockPath(ref.stockId, context.smallStockPictures === true)}` : null
  return (ref.pictureId ? context.pictureUrl(ref.pictureId) : null) ?? stock
    ?? (standIn ? context.missingPictureUrl ?? null : null)
}

type ButtonProps = Pick<Extract<NewsletterBlock, { type: 'Button' }>['props'], 'color' | 'look' | 'size' | 'width'>
  & { label: string; url: string }

/** A button as a table of its own; the caller places it. */
export const buttonTable = (props: ButtonProps, draw: NewsletterDraw): string => {
  const look = newsletterButtonLook(draw.style, draw.surface, props)
  const label = `style="display:${look.full ? 'block' : 'inline-block'};padding:${look.paddingY}px ${look.paddingX}px;`
    + `font-family:${esc(draw.stack)};font-size:${look.fontSize}px;font-weight:700;line-height:1.2;`
    + `color:${look.color};text-decoration:none;${look.full ? 'text-align:center;' : ''}"`
  const inner = props.url.trim()
    ? `<a href="${linkHref(props.url, draw)}" target="_blank" ${label}>${esc(props.label)}</a>`
    : `<span ${label}>${esc(props.label)}</span>`
  const face = look.background
    ? `bgcolor="${look.background}" style="background:${look.background};border-radius:${look.radius}px;"`
    : `style="border:2px solid ${look.border ?? look.color};border-radius:${look.radius}px;"`
  return `<table ${NL_TABLE}${look.full ? ' width="100%"' : ''}${look.background ? '' : ' style="border-collapse:separate;"'}>`
    + `<tr><td ${face}>${inner}</td></tr></table>`
}

/** A picture as an `img` that fills the room it is given, optionally a link. */
export const pictureTag = (
  input: { alt: string; href?: string; radius: number; src: string; width: number },
): string => {
  const image = `<img src="${esc(input.src)}" width="${input.width}" alt="${esc(input.alt)}" `
    + `style="display:block;width:100%;height:auto;border:0;border-radius:${input.radius}px;">`
  return input.href ? `<a href="${esc(input.href)}" target="_blank" style="text-decoration:none;">${image}</a>` : image
}

/** A round portrait of a fixed size. */
export const portraitTag = (src: string, alt: string, size: number): string =>
  `<img src="${esc(src)}" width="${size}" height="${size}" alt="${esc(alt)}" `
  + `style="display:block;width:${size}px;height:${size}px;border:0;border-radius:${size}px;">`

/** The space between the parts of one element. */
export const ELEMENT_GAP = M.blockGap / 2
