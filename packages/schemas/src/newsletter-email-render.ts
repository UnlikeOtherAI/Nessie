import type { UiLanguage } from './identity.js'
import {
  NEWSLETTER_COLUMN_WIDTHS,
  NEWSLETTER_EMAIL_METRICS as M,
  escapeNewsletterHtml as esc,
  newsletterHtmlToText,
  type NewsletterAlign,
  type NewsletterBlock,
  type NewsletterEmailDocument,
  type NewsletterEmailStyle,
} from './newsletter-email.js'
import { newsletterFontFallback, newsletterFontHref, newsletterFontStack } from './newsletter-fonts.js'

/**
 * The email as it is sent: one function from the stored document to the HTML
 * and the plain text a mail server takes. The builder's preview shows this
 * same HTML, so "as it will arrive" is the thing itself and not a drawing of
 * it (docs/standards/newsletter.md → "The email").
 *
 * Layout is tables with inline styles, because that is what mail apps agree
 * on: Outlook lays out with Word, Gmail drops most of a stylesheet. The one
 * stylesheet here only stacks the columns on a narrow screen.
 */

/** The footer's words, in the sender's language. `{{team}}` is the team's name. */
export type NewsletterFooterWords = { because: string; unsubscribe: string; unsubscribeAll: string }

export const NEWSLETTER_FOOTER_WORDS: Record<UiLanguage, NewsletterFooterWords> = {
  cs: {
    because: 'Tento e-mail dostáváte, protože jste v seznamu odběratelů {{team}}.',
    unsubscribe: 'Odhlásit se z tohoto seznamu',
    unsubscribeAll: 'Odhlásit všechny newslettery od {{team}}',
  },
  de: {
    because: 'Sie erhalten diese E-Mail, weil Sie auf einer Verteilerliste von {{team}} stehen.',
    unsubscribe: 'Von dieser Liste abmelden',
    unsubscribeAll: 'Alle Newsletter von {{team}} abbestellen',
  },
  'en-GB': {
    because: 'You are getting this because you are on a mailing list of {{team}}.',
    unsubscribe: 'Unsubscribe from this list',
    unsubscribeAll: 'Unsubscribe from every newsletter from {{team}}',
  },
  'en-US': {
    because: 'You are getting this because you are on a mailing list of {{team}}.',
    unsubscribe: 'Unsubscribe from this list',
    unsubscribeAll: 'Unsubscribe from every newsletter from {{team}}',
  },
  es: {
    because: 'Recibes este correo porque estás en una lista de correo de {{team}}.',
    unsubscribe: 'Darse de baja de esta lista',
    unsubscribeAll: 'Darse de baja de todos los boletines de {{team}}',
  },
  fr: {
    because: 'Vous recevez cet e-mail parce que vous figurez sur une liste de diffusion de {{team}}.',
    unsubscribe: 'Se désabonner de cette liste',
    unsubscribeAll: 'Se désabonner de toutes les newsletters de {{team}}',
  },
  it: {
    because: 'Ricevi questa email perché sei in una lista di distribuzione di {{team}}.',
    unsubscribe: 'Annulla l’iscrizione a questa lista',
    unsubscribeAll: 'Annulla l’iscrizione a tutte le newsletter di {{team}}',
  },
}

export type NewsletterRenderContext = {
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
  subject: string
  teamName: string
  /** The address a link is sent as: the click-counting one, or itself in a preview. */
  trackLink: (url: string) => string
  /** Null in a preview and a test, where the links lead nowhere. */
  unsubscribeAllUrl: string | null
  unsubscribeUrl: string | null
}

const clampByte = (value: number) => Math.max(0, Math.min(255, Math.round(value)))
const channels = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16),
]

/** A colour part of the way from one to another: mail apps do not all honour opacity. */
const mix = (from: string, to: string, share: number): string =>
  `#${channels(from).map((value, index) =>
    clampByte(value + ((channels(to)[index] ?? value) - value) * share).toString(16).padStart(2, '0')).join('')}`

/** White on a dark button, near-black on a light one, so the label is always readable. */
export const newsletterButtonTextColor = (accent: string): string => {
  const [red, green, blue] = channels(accent).map((value) => {
    const share = value / 255
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0)
  return luminance > 0.45 ? '#111827' : '#ffffff'
}

/** The footer's quieter text: the text colour most of the way to full strength over the page. */
export const newsletterFooterColor = (style: NewsletterEmailStyle): string =>
  mix(style.textColor, style.backgroundColor, 0.35)

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
const PARAGRAPH_GAP = 12
const isWebLink = (url: string) => /^https?:\/\//i.test(url.trim())

type Draw = { context: NewsletterRenderContext; stack: string; style: NewsletterEmailStyle }

const linkHref = (url: string, draw: Draw): string =>
  esc(isWebLink(url) ? draw.context.trackLink(url.trim()) : url.trim())

/**
 * A Text block's markup with the styles a mail app needs written on each tag.
 * The input is the stored rich text, which the server has already reduced to
 * `NEWSLETTER_RICH_TEXT`; this adds, and never trusts it for safety.
 */
export const newsletterRichTextHtml = (html: string, draw: Draw): string => {
  const flow = `margin:${PARAGRAPH_GAP}px 0 0 0;`
  const styled = html
    .replace(/<p(?:\s+style="\s*text-align:\s*(left|center|right)\s*;?\s*")?\s*>/gi,
      (_whole, align: string | undefined) => `<p style="${flow}${align ? `text-align:${align};` : ''}">`)
    .replace(/<(ul|ol)\s*>/gi, (_whole, tag: string) => `<${tag} style="${flow}padding:0 0 0 24px;">`)
    .replace(/<li\s*>/gi, '<li style="margin:0 0 4px 0;">')
    .replace(/<blockquote\s*>/gi, `<blockquote style="${flow}padding:0 0 0 12px;border-left:3px solid #d1d5db;">`)
    .replace(/<a\s[^>]*?href="([^"]*)"[^>]*>/gi, (_whole, href: string) =>
      `<a href="${linkHref(newsletterHtmlToText(href), draw)}" target="_blank" `
      + `style="color:${draw.style.accentColor};text-decoration:underline;">`)
    // A list item's own paragraph sits on the bullet's line, not a gap below it.
    .replace(/(<li[^>]*>)\s*<p style="margin:\d+px 0 0 0;/gi, '$1<p style="margin:0;')
  // The first thing in the block starts at its top edge.
  return styled.replace(flow, 'margin:0;')
}

const aligned = (align: NewsletterAlign, inner: string): string =>
  `<table ${TABLE} width="100%"><tr><td align="${align}">${inner}</td></tr></table>`

const renderBlock = (entry: NewsletterBlock, draw: Draw, available: number): string => {
  const { context, style } = draw
  switch (entry.type) {
    case 'Logo': {
      const height = M.logo[entry.props.size]
      const mark = context.logoUrl
        ? `<img src="${esc(context.logoUrl)}" height="${height}" alt="${esc(context.teamName)}" `
          + `style="display:block;height:${height}px;width:auto;border:0;border-radius:8px;">`
        : `<span style="font-size:${Math.round(height / 2.4)}px;font-weight:700;">${esc(context.teamName)}</span>`
      return aligned(entry.props.align, mark)
    }
    case 'Heading': {
      const type = M.heading[entry.props.level]
      return `<${entry.props.level} style="margin:0;font-size:${type.fontSize}px;line-height:${type.lineHeight};`
        + `font-weight:700;text-align:${entry.props.align};">${esc(entry.props.text)}</${entry.props.level}>`
    }
    case 'Text':
      return `<div style="font-size:${M.text.fontSize}px;line-height:${M.text.lineHeight};">`
        + `${newsletterRichTextHtml(entry.props.html, draw)}</div>`
    case 'Picture': {
      const url = (entry.props.pictureId ? context.pictureUrl(entry.props.pictureId) : null)
        ?? context.missingPictureUrl ?? null
      if (!url) return ''
      const width = Math.round(entry.props.width === 'half' ? available / 2 : available)
      const image = `<img src="${esc(url)}" width="${width}" alt="${esc(entry.props.alt)}" `
        + `style="display:block;width:100%;max-width:${width}px;height:auto;border:0;border-radius:4px;">`
      const linked = entry.props.link.trim()
        ? `<a href="${linkHref(entry.props.link, draw)}" target="_blank" style="text-decoration:none;">${image}</a>`
        : image
      return aligned(entry.props.align,
        `<table ${TABLE} width="${width}" style="width:${entry.props.width === 'half' ? '50%' : '100%'};`
        + `max-width:${width}px;"><tr><td>${linked}</td></tr></table>`)
    }
    case 'Button': {
      const text = newsletterButtonTextColor(style.accentColor)
      const label = `style="display:inline-block;padding:${M.button.paddingY}px ${M.button.paddingX}px;`
        + `font-family:${esc(draw.stack)};font-size:${M.button.fontSize}px;font-weight:700;line-height:1.2;`
        + `color:${text};text-decoration:none;"`
      const inner = entry.props.url.trim()
        ? `<a href="${linkHref(entry.props.url, draw)}" target="_blank" ${label}>${esc(entry.props.label)}</a>`
        : `<span ${label}>${esc(entry.props.label)}</span>`
      return aligned(entry.props.align,
        `<table ${TABLE}><tr><td bgcolor="${style.accentColor}" style="background:${style.accentColor};`
        + `border-radius:${M.button.radius}px;">${inner}</td></tr></table>`)
    }
    case 'Columns': {
      const [left, right] = NEWSLETTER_COLUMN_WIDTHS[entry.props.layout]
      const inner = available - M.columnGap
      const half = M.columnGap / 2
      const side = (blocks: NewsletterBlock[], share: number, padding: string, edge: string) =>
        `<td class="nl-col ${edge}" width="${share}%" valign="top" style="width:${share}%;padding:${padding};">`
        + `${renderBlocks(blocks, draw, Math.round(inner * share / 100))}</td>`
      return `<table ${TABLE} width="100%"><tr>`
        + side(entry.props.left, left, `0 ${half}px 0 0`, 'nl-col-first')
        + side(entry.props.right, right, `0 0 0 ${half}px`, 'nl-col-last')
        + '</tr></table>'
    }
    case 'Divider':
      return `<table ${TABLE} width="100%"><tr><td style="border-top:1px solid #d9dce1;font-size:0;line-height:0;`
        + 'height:1px;">&nbsp;</td></tr></table>'
    case 'Spacer': {
      const height = M.spacer[entry.props.height]
      return `<table ${TABLE} width="100%"><tr><td height="${height}" style="height:${height}px;font-size:0;`
        + 'line-height:0;">&nbsp;</td></tr></table>'
    }
  }
}

/** Block after block, a gap between them and none after the last. */
const renderBlocks = (blocks: readonly NewsletterBlock[], draw: Draw, available: number): string => {
  const drawn = blocks.map((entry) => renderBlock(entry, draw, available)).filter((html) => html.length > 0)
  if (drawn.length === 0) return ''
  return `<table ${TABLE} width="100%">${drawn.map((html, index) =>
    `<tr><td style="padding:0 0 ${index === drawn.length - 1 ? 0 : M.blockGap}px 0;">${html}</td></tr>`).join('')}</table>`
}

const footerWords = (context: NewsletterRenderContext): NewsletterFooterWords => {
  const words = NEWSLETTER_FOOTER_WORDS[context.language]
  const named = (text: string) => text.replaceAll('{{team}}', context.teamName)
  return {
    because: named(words.because),
    unsubscribe: named(words.unsubscribe),
    unsubscribeAll: named(words.unsubscribeAll),
  }
}

const renderFooter = (draw: Draw): string => {
  const { context, style } = draw
  const words = footerWords(context)
  const color = newsletterFooterColor(style)
  const link = (url: string | null, label: string) =>
    `<a href="${url ? esc(url) : '#'}" style="color:${color};text-decoration:underline;">${esc(label)}</a>`
  const address = context.postalAddress.trim()
    ? `<div>${context.postalAddress.trim().split(/\r?\n/).map((line) => esc(line)).join('<br>')}</div>` : ''
  return `<tr><td align="center" style="padding:${M.pagePadding}px 16px 0 16px;font-family:${esc(draw.stack)};`
    + `font-size:${M.footer.fontSize}px;line-height:${M.footer.lineHeight};color:${color};">`
    + `<div>${esc(words.because)}</div>`
    + `<div>${link(context.unsubscribeUrl, words.unsubscribe)} &nbsp;&middot;&nbsp; `
    + `${link(context.unsubscribeAllUrl, words.unsubscribeAll)}</div>${address}</td></tr>`
}

/** The whole message a mail app renders. */
export const renderNewsletterHtml = (document: NewsletterEmailDocument, context: NewsletterRenderContext): string => {
  const style = document.root.props
  const stack = newsletterFontStack(style.fontFamily)
  const draw: Draw = { context, stack, style }
  const fontHref = newsletterFontHref(style.fontFamily)
  const inner = M.width - M.cardPadding * 2
  // The line an inbox shows after the subject, then padding so the body's first words do not follow it.
  const preheader = context.previewText.trim()
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${esc(context.previewText.trim())}`
      + `${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>` : ''
  const pixel = context.openPixelUrl
    ? `<img src="${esc(context.openPixelUrl)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px;">`
    : ''
  return [
    '<!doctype html>',
    `<html lang="${esc(context.language)}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="x-apple-disable-message-reformatting">',
    `<title>${esc(context.subject)}</title>`,
    fontHref ? `<link rel="stylesheet" href="${esc(fontHref)}">` : '',
    // Outlook falls to Times New Roman when a web font leads the stack, so it is told the fallback outright.
    '<!--[if mso]><style>body,table,td,a,p,h1,h2,li,span,div{'
    + `font-family:${newsletterFontFallback(style.fontFamily)} !important;}</style><![endif]-->`,
    '<style>',
    'body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}',
    'table{border-collapse:collapse;}',
    `@media (max-width:${M.width + 20}px){`,
    `.nl-card{padding:${M.cardPaddingPhone}px !important;}`,
    '.nl-col{display:block !important;width:100% !important;padding:0 !important;}',
    `.nl-col-first{padding-bottom:${M.blockGap}px !important;}`,
    '}',
    '</style></head>',
    `<body style="margin:0;padding:0;background:${style.backgroundColor};">`,
    preheader,
    `<table ${TABLE} width="100%" bgcolor="${style.backgroundColor}" style="background:${style.backgroundColor};">`,
    `<tr><td align="center" style="padding:${M.pagePadding}px 12px;">`,
    `<table ${TABLE} width="${M.width}" style="width:100%;max-width:${M.width}px;">`,
    `<tr><td class="nl-card" bgcolor="#ffffff" style="background:#ffffff;border-radius:${M.cardRadius}px;`
    + `padding:${M.cardPadding}px;font-family:${esc(stack)};color:${style.textColor};">`,
    renderBlocks(document.content, draw, inner),
    '</td></tr>',
    renderFooter(draw),
    '</table></td></tr></table>',
    pixel,
    '</body></html>',
  ].filter((line) => line.length > 0).join('\n')
}

const textOfBlock = (entry: NewsletterBlock, context: NewsletterRenderContext): string[] => {
  const tracked = (url: string) => (isWebLink(url) ? context.trackLink(url.trim()) : url.trim())
  switch (entry.type) {
    case 'Logo': return [context.teamName]
    case 'Heading': return entry.props.text.trim() ? [entry.props.text.trim()] : []
    case 'Text': {
      const withLinks = entry.props.html.replace(/<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
        (_whole, href: string, label: string) => `${label} (${tracked(newsletterHtmlToText(href))})`)
      const text = newsletterHtmlToText(withLinks)
      return text ? [text] : []
    }
    case 'Picture': {
      const link = entry.props.link.trim()
      return link ? [`${entry.props.alt.trim() || link}: ${tracked(link)}`] : []
    }
    case 'Button': return entry.props.url.trim() ? [`${entry.props.label.trim()}: ${tracked(entry.props.url)}`] : []
    case 'Columns': return [...entry.props.left, ...entry.props.right].flatMap((child) => textOfBlock(child, context))
    case 'Divider': return ['----------']
    case 'Spacer': return []
  }
}

/** The same email for a reader whose mail app shows no HTML. */
export const renderNewsletterText = (document: NewsletterEmailDocument, context: NewsletterRenderContext): string => {
  const words = footerWords(context)
  const footer = [
    words.because,
    context.unsubscribeUrl ? `${words.unsubscribe}: ${context.unsubscribeUrl}` : '',
    context.unsubscribeAllUrl ? `${words.unsubscribeAll}: ${context.unsubscribeAllUrl}` : '',
    context.postalAddress.trim(),
  ].filter((line) => line.length > 0)
  return [
    ...document.content.flatMap((entry) => textOfBlock(entry, context)),
    '----------',
    ...footer,
  ].join('\n\n')
}

/** A preview's context: nothing counted, nothing unsubscribed, links as they were written. */
export const newsletterPreviewContext = (
  input: Pick<NewsletterRenderContext, 'language' | 'logoUrl' | 'missingPictureUrl' | 'pictureUrl' | 'postalAddress'
    | 'previewText' | 'subject' | 'teamName'>,
): NewsletterRenderContext => ({
  ...input, openPixelUrl: null, trackLink: (url) => url, unsubscribeAllUrl: null, unsubscribeUrl: null,
})
