import { renderEmailPictureCell } from './email-picture-cell.js'
import type { UiLanguage } from './identity.js'
import {
  NEWSLETTER_COLUMN_WIDTHS,
  NEWSLETTER_EMAIL_METRICS as M,
  escapeNewsletterHtml as esc,
  newsletterColumnSides,
  newsletterHtmlToText,
  type NewsletterAlign,
  type NewsletterBlock,
  type NewsletterEmailDocument,
  type NewsletterEmailStyle,
} from './newsletter-email.js'
import {
  newsletterButtonLook,
  newsletterCardColor,
  newsletterDividerLook,
  newsletterFooterColor,
  newsletterHeadingType,
  newsletterLinkColor,
  newsletterPictureRadius,
  newsletterSectionSpace,
  newsletterSocialTone,
  newsletterSurfaceTextColor,
} from './newsletter-email-look.js'
import { NEWSLETTER_FOOTER_WORDS, newsletterSocialName, type NewsletterFooterWords } from './newsletter-email-words.js'
import { newsletterFontFallback, newsletterFontHref, newsletterFontStack } from './newsletter-fonts.js'
import { isNewsletterStockId, newsletterSocialIconPath, newsletterStockPath } from './newsletter-stock.js'

export * from './newsletter-email-look.js'
export * from './newsletter-email-words.js'

/**
 * The email as it is sent: one function from the stored document to the HTML
 * and the plain text a mail server takes. The builder's preview shows this
 * same HTML, so "as it will arrive" is the thing itself and not a drawing of
 * it (docs/standards/newsletter.md → "The email").
 *
 * Layout is tables with inline styles, because that is what mail apps agree
 * on: Outlook lays out with Word, Gmail drops most of a stylesheet. The one
 * stylesheet here only changes what a narrow screen shows.
 */

export type NewsletterRenderContext = {
  /**
   * The admin's public origin, where Nessie's own stock pictures and social
   * icons are. Without it a stock picture is left out and a Social block is
   * written as words.
   */
  assetOrigin?: string | null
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
  /** A preview draws a Social icon whose address is not written yet; a sent email leaves it out. */
  showUnlinkedSocial?: boolean
  subject: string
  teamName: string
  /** The address a link is sent as: the click-counting one, or itself in a preview. */
  trackLink: (url: string) => string
  /** Null in a preview and a test, where the links lead nowhere. */
  unsubscribeAllUrl: string | null
  unsubscribeUrl: string | null
}

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
const PARAGRAPH_GAP = 12
const BOX_BORDER = 2
const isWebLink = (url: string) => /^https?:\/\//i.test(url.trim())

type Draw = {
  context: NewsletterRenderContext
  /** The headings' own family, or null where they are set in the email's. */
  headingStack: string | null
  stack: string
  style: NewsletterEmailStyle
  /** The colour under the block being drawn: the card, a band, a box, a column drawn as a card. */
  surface: string
}

const trackedLink = (url: string, draw: Draw): string =>
  isWebLink(url) ? draw.context.trackLink(url.trim()) : url.trim()

const linkHref = (url: string, draw: Draw): string => esc(trackedLink(url, draw))

/**
 * A Text block's markup with the styles a mail app needs written on each tag.
 * The input is the stored rich text, which the server has already reduced to
 * `NEWSLETTER_RICH_TEXT`; this adds, and never trusts it for safety.
 */
export const newsletterRichTextHtml = (
  html: string,
  draw: Pick<Draw, 'context' | 'style'> & { surface?: string },
): string => {
  const flow = `margin:${PARAGRAPH_GAP}px 0 0 0;`
  const link = newsletterLinkColor(draw.style, draw.surface ?? newsletterCardColor(draw.style))
  const styled = html
    .replace(/<p(?:\s+style="\s*text-align:\s*(left|center|right)\s*;?\s*")?\s*>/gi,
      (_whole, align: string | undefined) => `<p style="${flow}${align ? `text-align:${align};` : ''}">`)
    .replace(/<(ul|ol)\s*>/gi, (_whole, tag: string) => `<${tag} style="${flow}padding:0 0 0 24px;">`)
    .replace(/<li\s*>/gi, '<li style="margin:0 0 4px 0;">')
    .replace(/<blockquote\s*>/gi, `<blockquote style="${flow}padding:0 0 0 12px;border-left:3px solid #d1d5db;">`)
    .replace(/<a\s[^>]*?href="([^"]*)"[^>]*>/gi, (_whole, href: string) => {
      const address = newsletterHtmlToText(href)
      return `<a href="${esc(isWebLink(address) ? draw.context.trackLink(address.trim()) : address.trim())}" `
        + `target="_blank" style="color:${link};text-decoration:underline;">`
    })
    // A list item's own paragraph sits on the bullet's line, not a gap below it.
    .replace(/(<li[^>]*>)\s*<p style="margin:\d+px 0 0 0;/gi, '$1<p style="margin:0;')
  // The first thing in the block starts at its top edge.
  return styled.replace(flow, 'margin:0;')
}

const aligned = (align: NewsletterAlign, inner: string): string =>
  `<table ${TABLE} width="100%"><tr><td align="${align}">${inner}</td></tr></table>`

/** The narrowest column whose picture grows with it on a phone; a small portrait stays small. */
const PHONE_FILL = 200
const PICTURE_SHARES = { full: '100%', half: '50%', quarter: '25%', third: '33.33%' } as const

type Columns = Extract<NewsletterBlock, { type: 'Columns' }>

/** Columns as cards: each its own surface, the gaps cells of their own so every card is as tall as the tallest. */
const renderCardColumns = (entry: Columns, draw: Draw, available: number): string => {
  const { cellBackground, cellBorder, layout, phone, valign } = entry.props
  const sides = newsletterColumnSides(layout)
  const widths = NEWSLETTER_COLUMN_WIDTHS[layout]
  const stack = phone !== 'keep'
  const surface = cellBackground ?? draw.surface
  const inside: Draw = { ...draw, surface }
  const room = available - M.columnGap * (sides.length - 1)
  const edge = cellBorder ? 2 : 0
  const cells = sides.map((side, index) => {
    const share = widths[index] ?? 0
    const width = Math.round(room * share / 100) - M.cell.padding * 2 - edge
    return `<td${stack ? ' class="nl-col nl-cell"' : ''} width="${share}%" valign="${valign ?? 'top'}"`
      + `${cellBackground ? ` bgcolor="${cellBackground}"` : ''} style="width:${share}%;`
      + `${cellBackground ? `background:${cellBackground};` : ''}${cellBorder ? `border:1px solid ${cellBorder};` : ''}`
      + `border-radius:${M.cell.radius}px;padding:${M.cell.padding}px;`
      + `color:${newsletterSurfaceTextColor(draw.style, surface)};">`
      + `${renderBlocks(entry.props[side], inside, width)}</td>`
  })
  const gap = `<td${stack ? ' class="nl-gap"' : ''} width="${M.columnGap}" style="width:${M.columnGap}px;`
    + 'font-size:0;line-height:0;">&nbsp;</td>'
  return `<table ${TABLE} width="100%" style="border-collapse:separate;"><tr>${cells.join(gap)}</tr></table>`
}

const renderSocial = (entry: Extract<NewsletterBlock, { type: 'Social' }>, draw: Draw): string => {
  const { context } = draw
  const links = entry.props.links.filter((link) => link.url.trim() || context.showUnlinkedSocial)
  if (links.length === 0) return ''
  const size = M.social[entry.props.size ?? 'md']
  const tone = newsletterSocialTone(entry.props.tone, draw.surface)
  const href = (url: string) => (url.trim() ? linkHref(url, draw) : '#')
  if (!context.assetOrigin) {
    const colour = newsletterLinkColor(draw.style, draw.surface)
    return aligned(entry.props.align, `<span style="font-size:${M.text.sizes.sm}px;">${links.map((link) =>
      `<a href="${href(link.url)}" target="_blank" style="color:${colour};text-decoration:underline;">`
      + `${esc(newsletterSocialName(link.network, context.language))}</a>`).join(' &nbsp;&middot;&nbsp; ')}</span>`)
  }
  const half = M.social.gap / 2
  const cells = links.map((link) => {
    const src = `${context.assetOrigin}${newsletterSocialIconPath(link.network, tone, entry.props.iconShape ?? 'plain')}`
    return `<td style="padding:0 ${half}px;"><a href="${href(link.url)}" target="_blank" style="text-decoration:none;">`
      + `<img src="${esc(src)}" width="${size}" height="${size}" alt="${esc(newsletterSocialName(link.network, context.language))}" `
      + `style="display:block;width:${size}px;height:${size}px;border:0;"></a></td>`
  })
  return aligned(entry.props.align, `<table ${TABLE}><tr>${cells.join('')}</tr></table>`)
}

/** `flush`: the block fills a band that has no space of its own, so a picture meets the email's edges. */
const renderBlock = (entry: NewsletterBlock, draw: Draw, available: number, flush = false): string => {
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
      const type = newsletterHeadingType(entry.props.level)
      const family = draw.headingStack ? `font-family:${esc(draw.headingStack)};` : ''
      return `<${type.tag}${entry.props.level === 'display' ? ' class="nl-display"' : ''} style="margin:0;${family}`
        + `font-size:${type.fontSize}px;line-height:${type.lineHeight};font-weight:700;`
        + `${entry.props.color ? `color:${entry.props.color};` : ''}text-align:${entry.props.align};">`
        + `${esc(entry.props.text)}</${type.tag}>`
    }
    case 'Text':
      return `<div style="font-size:${M.text.sizes[entry.props.size ?? 'md']}px;line-height:${M.text.lineHeight};`
        + `${entry.props.color ? `color:${entry.props.color};` : ''}">`
        + `${newsletterRichTextHtml(entry.props.html, draw)}</div>`
    case 'Picture': {
      const stock = entry.props.stockId && isNewsletterStockId(entry.props.stockId) && context.assetOrigin
        ? `${context.assetOrigin}${newsletterStockPath(entry.props.stockId)}` : null
      const url = (entry.props.pictureId ? context.pictureUrl(entry.props.pictureId) : null)
        ?? stock ?? context.missingPictureUrl ?? null
      if (!url) return ''
      const width = Math.round(available * M.picture[entry.props.width])
      return aligned(entry.props.align, renderEmailPictureCell({
        // A picture that fills a column worth filling fills it on a phone too, where the column is the email's width.
        ...(entry.props.width === 'full' && width >= PHONE_FILL ? { className: 'nl-pic' } : {}),
        description: entry.props.alt,
        href: entry.props.link.trim() ? trackedLink(entry.props.link, draw) : undefined,
        radius: newsletterPictureRadius(entry.props.corners, flush && entry.props.width === 'full'),
        share: PICTURE_SHARES[entry.props.width],
        src: url,
        width,
      }))
    }
    case 'Button': {
      const look = newsletterButtonLook(style, draw.surface, entry.props)
      const label = `style="display:${look.full ? 'block' : 'inline-block'};padding:${look.paddingY}px ${look.paddingX}px;`
        + `font-family:${esc(draw.stack)};font-size:${look.fontSize}px;font-weight:700;line-height:1.2;`
        + `color:${look.color};text-decoration:none;${look.full ? 'text-align:center;' : ''}"`
      const inner = entry.props.url.trim()
        ? `<a href="${linkHref(entry.props.url, draw)}" target="_blank" ${label}>${esc(entry.props.label)}</a>`
        : `<span ${label}>${esc(entry.props.label)}</span>`
      const face = look.background
        ? `bgcolor="${look.background}" style="background:${look.background};border-radius:${look.radius}px;"`
        : `style="border:2px solid ${look.border ?? look.color};border-radius:${look.radius}px;"`
      return aligned(entry.props.align,
        `<table ${TABLE}${look.full ? ' width="100%"' : ''}${look.background ? '' : ' style="border-collapse:separate;"'}>`
        + `<tr><td ${face}>${inner}</td></tr></table>`)
    }
    case 'Social': return renderSocial(entry, draw)
    case 'Columns': {
      if (entry.props.cellBackground || entry.props.cellBorder) return renderCardColumns(entry, draw, available)
      const sides = newsletterColumnSides(entry.props.layout)
      const widths = NEWSLETTER_COLUMN_WIDTHS[entry.props.layout]
      const inner = available - M.columnGap * (sides.length - 1)
      const half = M.columnGap / 2
      const stack = entry.props.phone !== 'keep'
      // On a phone the columns stack, and each but the last keeps a block's gap below it.
      const cells = sides.map((side, index) => {
        const share = widths[index] ?? 0
        const last = index === sides.length - 1
        const padding = `0 ${last ? 0 : half}px 0 ${index === 0 ? 0 : half}px`
        return `<td${stack ? ` class="nl-col${last ? '' : ' nl-col-gap'}"` : ''} width="${share}%" `
          + `valign="${entry.props.valign ?? 'top'}" style="width:${share}%;padding:${padding};">`
          + `${renderBlocks(entry.props[side], draw, Math.round(inner * share / 100))}</td>`
      })
      return `<table ${TABLE} width="100%"><tr>${cells.join('')}</tr></table>`
    }
    // A band is the card's own row (`renderCard`); here is what it holds, or the whole of a box.
    case 'Section': {
      const space = newsletterSectionSpace(entry.props)
      const inside: Draw = { ...draw, surface: entry.props.background }
      if (!space.box) return renderBlocks(entry.props.blocks, inside, available, space.paddingX === 0)
      const { background, border } = entry.props
      const room = available - space.paddingX * 2 - (border ? BOX_BORDER * 2 : 0)
      return `<table ${TABLE} width="100%" style="border-collapse:separate;"><tr>`
        + `<td${space.paddingX > 0 ? ' class="nl-box"' : ''} bgcolor="${background}" style="background:${background};`
        + `${border ? `border:${BOX_BORDER}px solid ${border};` : ''}border-radius:${M.box.radius}px;`
        + `padding:${space.paddingY}px ${space.paddingX}px;color:${newsletterSurfaceTextColor(style, background)};">`
        + `${renderBlocks(entry.props.blocks, inside, room, space.paddingX === 0)}</td></tr></table>`
    }
    case 'Divider': {
      const look = newsletterDividerLook(entry.props)
      const whole = look.width === '100%'
      const line = `<table ${TABLE} width="${look.width.replace('px', '')}"${whole ? '' : ` style="width:${look.width};"`}>`
        + `<tr><td style="border-top:${look.thickness}px solid ${look.color};font-size:0;line-height:0;`
        + 'height:1px;">&nbsp;</td></tr></table>'
      return whole ? line : aligned(entry.props.align ?? 'center', line)
    }
    case 'Spacer': {
      const height = M.spacer[entry.props.height]
      return `<table ${TABLE} width="100%"><tr><td height="${height}" style="height:${height}px;font-size:0;`
        + 'line-height:0;">&nbsp;</td></tr></table>'
    }
  }
}

/** Block after block, a gap between them and none after the last. */
const renderBlocks = (blocks: readonly NewsletterBlock[], draw: Draw, available: number, flush = false): string => {
  const drawn = blocks.map((entry) => renderBlock(entry, draw, available, flush)).filter((html) => html.length > 0)
  if (drawn.length === 0) return ''
  return `<table ${TABLE} width="100%">${drawn.map((html, index) =>
    `<tr><td style="padding:0 0 ${index === drawn.length - 1 ? 0 : M.blockGap}px 0;">${html}</td></tr>`).join('')}</table>`
}

/**
 * The card, row by row. A band reaches from one side of the card to the other
 * and meets the band beside it with no gap; every other block — a box among
 * them — keeps the card's padding at its sides, the gap between blocks, and
 * the card's padding where it meets a band or the card's edge.
 */
const renderCard = (blocks: readonly NewsletterBlock[], draw: Draw, available: number): string => {
  const rows = blocks
    .map((entry) => {
      const band = entry.type === 'Section' && entry.props.shape !== 'box' ? entry : null
      const space = band ? newsletterSectionSpace(band.props) : null
      return { band, html: renderBlock(entry, draw, space ? M.width - space.paddingX * 2 : available), space }
    })
    // An empty band is still a band of colour; an empty picture is nothing.
    .filter((row) => row.band !== null || row.html.length > 0)
  if (rows.length === 0) return `<tr><td style="padding:${M.cardPadding}px;"></td></tr>`
  return rows.map((row, index) => {
    const before = rows[index - 1]
    const after = rows[index + 1]
    if (row.band !== null && row.space !== null) {
      const colour = row.band.props.background
      const top = before ? 0 : M.cardRadius
      const bottom = after ? 0 : M.cardRadius
      const edged = row.space.paddingX > 0
      return `<tr><td${edged ? ' class="nl-row"' : ''} bgcolor="${colour}" style="background:${colour};`
        + `color:${newsletterSurfaceTextColor(draw.style, colour)};padding:${row.space.paddingY}px ${row.space.paddingX}px;`
        + `border-radius:${top}px ${top}px ${bottom}px ${bottom}px;${edged ? '' : 'overflow:hidden;'}">${row.html}</td></tr>`
    }
    const atTop = !before || before.band !== null
    const atBottom = !after || after.band !== null
    const classes = ['nl-row', atTop ? 'nl-row-top' : '', atBottom ? 'nl-row-bottom' : ''].filter(Boolean).join(' ')
    return `<tr><td class="${classes}" style="padding:${atTop ? M.cardPadding : M.blockGap}px ${M.cardPadding}px `
      + `${atBottom ? M.cardPadding : 0}px ${M.cardPadding}px;">${row.html}</td></tr>`
  }).join('')
}

/** What the footer says and links to; an outreach email's plain-text footer is made from the same. */
export type NewsletterFooterContext = Pick<NewsletterRenderContext,
  'language' | 'postalAddress' | 'teamName' | 'unsubscribeAllUrl' | 'unsubscribeUrl'>

const footerWords = (context: NewsletterFooterContext): NewsletterFooterWords => {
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
  const heading = style.headingFontFamily && style.headingFontFamily !== style.fontFamily ? style.headingFontFamily : null
  const card = newsletterCardColor(style)
  const draw: Draw = { context, headingStack: heading ? newsletterFontStack(heading) : null, stack, style, surface: card }
  const fonts = [style.fontFamily, ...(heading ? [heading] : [])]
    .map((family) => newsletterFontHref(family)).filter((href): href is string => href !== null)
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
    ...fonts.map((href) => `<link rel="stylesheet" href="${esc(href)}">`),
    // Outlook falls to Times New Roman when a web font leads the stack, so it is told the fallback outright.
    '<!--[if mso]><style>body,table,td,a,p,h1,h2,li,span,div{'
    + `font-family:${newsletterFontFallback(style.fontFamily)} !important;}`
    + `${heading ? `h1,h2,h3{font-family:${newsletterFontFallback(heading)} !important;}` : ''}</style><![endif]-->`,
    '<style>',
    'body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}',
    'table{border-collapse:collapse;}',
    `@media (max-width:${M.width + 20}px){`,
    `.nl-row{padding-left:${M.cardPaddingPhone}px !important;padding-right:${M.cardPaddingPhone}px !important;}`,
    `.nl-row-top{padding-top:${M.cardPaddingPhone}px !important;}`,
    `.nl-row-bottom{padding-bottom:${M.cardPaddingPhone}px !important;}`,
    '.nl-col{display:block !important;width:100% !important;padding:0 !important;}',
    `.nl-col-gap{padding-bottom:${M.blockGap}px !important;}`,
    '.nl-col .nl-pic,.nl-col .nl-pic img{max-width:100% !important;}',
    `.nl-cell{box-sizing:border-box;padding:${M.cell.padding}px !important;}`,
    `.nl-gap{display:block !important;width:100% !important;height:${M.blockGap}px !important;}`,
    `.nl-box{padding-left:${M.cardPaddingPhone}px !important;padding-right:${M.cardPaddingPhone}px !important;}`,
    `.nl-display{font-size:${M.heading.displayPhone}px !important;}`,
    '}',
    '</style></head>',
    `<body style="margin:0;padding:0;background:${style.backgroundColor};">`,
    preheader,
    `<table ${TABLE} width="100%" bgcolor="${style.backgroundColor}" style="background:${style.backgroundColor};">`,
    `<tr><td align="center" style="padding:${M.pagePadding}px 12px;">`,
    `<table ${TABLE} width="${M.width}" style="width:100%;max-width:${M.width}px;">`,
    `<tr><td class="nl-card" bgcolor="${card}" style="background:${card};border-radius:${M.cardRadius}px;`
    + `font-family:${esc(stack)};color:${style.textColor};">`,
    `<table ${TABLE} width="100%">${renderCard(document.content, draw, inner)}</table>`,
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
    case 'Social': return entry.props.links.filter((link) => link.url.trim())
      .map((link) => `${newsletterSocialName(link.network, context.language)}: ${tracked(link.url)}`)
    case 'Columns': return newsletterColumnSides(entry.props.layout)
      .flatMap((side) => entry.props[side]).flatMap((child) => textOfBlock(child, context))
    case 'Section': return entry.props.blocks.flatMap((child) => textOfBlock(child, context))
    case 'Divider': return ['----------']
    case 'Spacer': return []
  }
}

/** The footer as plain text, one paragraph a line: why the reader gets it, how to leave, the team's address. */
export const newsletterFooterLines = (context: NewsletterFooterContext): string[] => {
  const words = footerWords(context)
  return [
    words.because,
    context.unsubscribeUrl ? `${words.unsubscribe}: ${context.unsubscribeUrl}` : '',
    context.unsubscribeAllUrl ? `${words.unsubscribeAll}: ${context.unsubscribeAllUrl}` : '',
    context.postalAddress.trim(),
  ].filter((line) => line.length > 0)
}

/** The same email for a reader whose mail app shows no HTML. */
export const renderNewsletterText = (document: NewsletterEmailDocument, context: NewsletterRenderContext): string => {
  const footer = newsletterFooterLines(context)
  return [
    ...document.content.flatMap((entry) => textOfBlock(entry, context)),
    '----------',
    ...footer,
  ].join('\n\n')
}

/** A preview's context: nothing counted, nothing unsubscribed, links as they were written. */
export const newsletterPreviewContext = (
  input: Pick<NewsletterRenderContext, 'assetOrigin' | 'language' | 'logoUrl' | 'missingPictureUrl' | 'pictureUrl'
    | 'postalAddress' | 'previewText' | 'subject' | 'teamName'>,
): NewsletterRenderContext => ({
  ...input,
  openPixelUrl: null,
  showUnlinkedSocial: true,
  trackLink: (url) => url,
  unsubscribeAllUrl: null,
  unsubscribeUrl: null,
})
