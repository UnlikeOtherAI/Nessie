import { renderEmailPictureCell } from './email-picture-cell.js'
import {
  NEWSLETTER_COLUMN_WIDTHS,
  NEWSLETTER_EMAIL_METRICS as M,
  escapeNewsletterHtml as esc,
  newsletterColumnSides,
  newsletterHtmlToText,
  type NewsletterBlock,
  type NewsletterEmailDocument,
  type NewsletterEmailStyle,
} from './newsletter-email.js'
import {
  NL_TABLE as TABLE,
  alignedCell as aligned,
  buttonTable,
  drawOn,
  headingFamily,
  isWebLink,
  linkHref,
  pictureSource,
  trackedLink,
  type NewsletterDraw as Draw,
  type NewsletterRenderContext,
} from './newsletter-email-draw.js'
import { isNewsletterElement } from './newsletter-email-elements.js'
import { drawNewsletterElement } from './newsletter-email-elements-render.js'
import {
  newsletterCardColor,
  newsletterDividerLook,
  newsletterFooterColor,
  newsletterHeadingType,
  newsletterLinkColor,
  newsletterPictureRadius,
  newsletterQuietColor,
  newsletterSectionSpace,
  newsletterSocialTone,
} from './newsletter-email-look.js'
import { newsletterFooterWordsFor, newsletterSocialName } from './newsletter-email-words.js'
import { newsletterFontFallback, newsletterFontHref, newsletterFontStack } from './newsletter-fonts.js'
import { newsletterSocialIconPath } from './newsletter-stock.js'

export * from './newsletter-email-look.js'
export * from './newsletter-email-words.js'
export * from './newsletter-email-render-text.js'
export {
  NEWSLETTER_ELEMENT_METRICS, NEWSLETTER_HERO_BASE, NEWSLETTER_HERO_INK,
} from './newsletter-email-elements-render.js'
export type { NewsletterDraw, NewsletterRenderContext } from './newsletter-email-draw.js'

/**
 * The email as it is sent: one function from the stored document to the HTML
 * a mail server takes (`newsletter-email-render-text.ts` is its plain text).
 * The builder's preview shows this same HTML, so "as it will arrive" is the
 * thing itself and not a drawing of it (docs/standards/newsletter.md → "The
 * email").
 *
 * Layout is tables with inline styles, because that is what mail apps agree
 * on: Outlook lays out with Word, Gmail drops most of a stylesheet. The one
 * stylesheet here only changes what a narrow screen shows.
 */

const PARAGRAPH_GAP = 12
const BOX_BORDER = 2
/** The narrowest column whose picture grows with it on a phone; a small portrait stays small. */
const PHONE_FILL = 150
const PICTURE_SHARES = { full: '100%', half: '50%', quarter: '25%', third: '33.33%' } as const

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

type Columns = Extract<NewsletterBlock, { type: 'Columns' }>

/** What a column is on a phone: under the one before it, beside it as on a desktop, or two across. */
const columnClass = (phone: Columns['props']['phone'], extra: string): string =>
  (phone === 'keep' ? '' : phone === 'pair' ? ' class="nl-col-pair"' : ` class="nl-col${extra}"`)

/**
 * Columns: each a cell, the gaps cells of their own, every width a share of
 * the row — so three columns are three equal columns, a row of cards keeps
 * its gaps, and all of it shrinks together where columns stay side by side
 * on a phone. With a colour or an outline each column is a card.
 */
const renderColumns = (entry: Columns, draw: Draw, available: number): string => {
  const { cellBackground, cellBorder, flip, layout, phone, valign } = entry.props
  const sides = newsletterColumnSides(layout)
  const widths = NEWSLETTER_COLUMN_WIDTHS[layout]
  const card = Boolean(cellBackground || cellBorder)
  const inside = cellBackground ? drawOn(draw, cellBackground) : draw
  const room = available - M.columnGap * (sides.length - 1)
  const percent = (pixels: number) => `${Math.round(pixels / available * 10000) / 100}%`
  const inset = card ? M.cell.padding * 2 + (cellBorder ? 2 : 0) : 0
  const cells = sides.map((side, index) => {
    const pixels = room * (widths[index] ?? 0) / 100
    const width = percent(pixels)
    const look = card
      ? `${cellBackground ? `background:${cellBackground};` : ''}${cellBorder ? `border:1px solid ${cellBorder};` : ''}`
        + `border-radius:${M.cell.radius}px;padding:${M.cell.padding}px;color:${inside.text};` : ''
    return `<td${columnClass(phone, card ? ' nl-cell' : '')}${flip ? ' dir="ltr"' : ''} width="${width}" `
      + `valign="${valign ?? 'top'}"${cellBackground ? ` bgcolor="${cellBackground}"` : ''} style="width:${width};${look}">`
      + `${renderBlocks(entry.props[side], inside, Math.round(pixels) - inset)}</td>`
  })
  const stacks = phone === 'stack' || phone === undefined
  const gap = `<td${stacks ? ' class="nl-gap"' : phone === 'pair' ? ' class="nl-gap-none"' : ''} width="${percent(M.columnGap)}" `
    + `style="width:${percent(M.columnGap)};font-size:0;line-height:0;">&nbsp;</td>`
  return `<table ${TABLE}${flip ? ' dir="rtl"' : ''} width="100%"${card ? ' style="border-collapse:separate;"' : ''}>`
    + `<tr>${cells.join(gap)}</tr></table>`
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

/** A block that holds others inside a surface of its own: a box Section, a Card. */
const boxed = (input: {
  background: string | undefined
  border: string | undefined
  borderWidth: number
  className: string
  draw: Draw
  inner: (inside: Draw, room: number) => string
  paddingX: number
  paddingY: number
  radius: number
  room: number
}): string => {
  const { background, border } = input
  const inside = background ? drawOn(input.draw, background) : input.draw
  const room = input.room - input.paddingX * 2 - (border ? input.borderWidth * 2 : 0)
  return `<table ${TABLE} width="100%" style="border-collapse:separate;"><tr>`
    + `<td${input.className ? ` class="${input.className}"` : ''}${background ? ` bgcolor="${background}"` : ''} style="`
    + `${background ? `background:${background};` : ''}${border ? `border:${input.borderWidth}px solid ${border};` : ''}`
    + `border-radius:${input.radius}px;padding:${input.paddingY}px ${input.paddingX}px;`
    + `${background ? `color:${inside.text};` : ''}">${input.inner(inside, room)}</td></tr></table>`
}

/** `flush`: the block fills a place that has no space of its own, so a picture meets the email's edges. */
const renderBlock = (entry: NewsletterBlock, draw: Draw, available: number, flush = false): string => {
  const { context } = draw
  if (isNewsletterElement(entry)) return drawNewsletterElement(entry, draw, available, flush)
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
      const phone = entry.props.level === 'display' || entry.props.level === 'giant' ? ` class="nl-${entry.props.level}"` : ''
      return `<${type.tag}${phone} style="margin:0;`
        + `${headingFamily(draw)}font-size:${type.fontSize}px;line-height:${type.lineHeight};font-weight:700;`
        + `${entry.props.color ? `color:${entry.props.color};` : ''}text-align:${entry.props.align};">`
        + `${esc(entry.props.text)}</${type.tag}>`
    }
    case 'Text': {
      const colour = entry.props.color ?? (entry.props.quiet ? newsletterQuietColor(draw.text, draw.surface) : null)
      return `<div style="font-size:${M.text.sizes[entry.props.size ?? 'md']}px;line-height:${M.text.lineHeight};`
        + `${colour ? `color:${colour};` : ''}">`
        + `${newsletterRichTextHtml(entry.props.html, draw)}</div>`
    }
    case 'Picture': {
      const url = pictureSource(entry.props, draw)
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
    case 'Button': return aligned(entry.props.align, buttonTable(entry.props, draw))
    case 'Social': return renderSocial(entry, draw)
    case 'Columns': return renderColumns(entry, draw, available)
    // A band is the card's own row (`renderCard`); here is what it holds, or the whole of a box.
    case 'Section': {
      const space = newsletterSectionSpace(entry.props)
      if (!space.box) {
        return renderBlocks(entry.props.blocks, drawOn(draw, entry.props.background), available, space.paddingX === 0)
      }
      return boxed({
        background: entry.props.background, border: entry.props.border, borderWidth: BOX_BORDER,
        className: space.paddingX > 0 ? 'nl-box' : '', draw,
        inner: (inside, room) => renderBlocks(entry.props.blocks, inside, room, space.paddingX === 0),
        paddingX: space.paddingX, paddingY: space.paddingY, radius: M.box.radius, room: available,
      })
    }
    case 'Card': {
      const padding = M.card.padding[entry.props.padding ?? 'md']
      return boxed({
        background: entry.props.background, border: entry.props.border, borderWidth: 1, className: '', draw,
        inner: (inside, room) => renderBlocks(entry.props.blocks, inside, room, padding === 0),
        paddingX: padding, paddingY: padding, radius: M.card.radius[entry.props.radius ?? 'md'], room: available,
      })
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

const drawFor = (context: NewsletterRenderContext, style: NewsletterEmailStyle): Draw => {
  const heading = style.headingFontFamily && style.headingFontFamily !== style.fontFamily
    ? style.headingFontFamily : null
  return {
    context, headingStack: heading ? newsletterFontStack(heading) : null, stack: newsletterFontStack(style.fontFamily),
    style, surface: newsletterCardColor(style), text: style.textColor,
  }
}

/** One block as the sent email draws it, for a canvas that shows a block exactly as it will arrive. */
export const renderNewsletterBlockHtml = (
  entry: NewsletterBlock,
  input: {
    available?: number
    context: NewsletterRenderContext
    flush?: boolean
    style: NewsletterEmailStyle
    /** Where the block sits, when that is not the card: a band's, a box's or a card-column's colour. */
    surface?: string
  },
): string => {
  const card = drawFor(input.context, input.style)
  const draw = input.surface && input.surface !== card.surface ? drawOn(card, input.surface) : card
  return renderBlock(entry, draw, input.available ?? M.width - M.cardPadding * 2, input.flush ?? false)
}

/**
 * The card, row by row. A band — and a hero, which is a picture from edge to
 * edge — reaches from one side of the card to the other and meets the row
 * beside it with no gap; every other block, a box among them, keeps the
 * card's padding at its sides, the gap between blocks, and the card's padding
 * where it meets a band or the card's edge.
 */
const renderCard = (blocks: readonly NewsletterBlock[], draw: Draw, available: number): string => {
  const rows = blocks
    .map((entry) => {
      if (entry.type === 'Hero') {
        return { colour: null, html: renderBlock(entry, draw, M.width, true), paddingX: 0, paddingY: 0, wide: true }
      }
      if (entry.type !== 'Section' || entry.props.shape === 'box') {
        return { colour: null, html: renderBlock(entry, draw, available), paddingX: 0, paddingY: 0, wide: false }
      }
      const space = newsletterSectionSpace(entry.props)
      return {
        colour: entry.props.background, html: renderBlock(entry, draw, M.width - space.paddingX * 2),
        paddingX: space.paddingX, paddingY: space.paddingY, wide: true,
      }
    })
    // An empty band is still a band of colour; an empty picture is nothing.
    .filter((row) => row.colour !== null || row.html.length > 0)
  if (rows.length === 0) return `<tr><td style="padding:${M.cardPadding}px;"></td></tr>`
  return rows.map((row, index) => {
    const before = rows[index - 1]
    const after = rows[index + 1]
    if (row.wide) {
      const top = before ? 0 : M.cardRadius
      const bottom = after ? 0 : M.cardRadius
      const edged = row.paddingX > 0
      const fill = row.colour
        ? ` bgcolor="${row.colour}" style="background:${row.colour};color:${drawOn(draw, row.colour).text};` : ' style="'
      return `<tr><td${edged ? ' class="nl-row"' : ''}${fill}padding:${row.paddingY}px ${row.paddingX}px;`
        + `border-radius:${top}px ${top}px ${bottom}px ${bottom}px;${edged ? '' : 'overflow:hidden;'}">${row.html}</td></tr>`
    }
    const atTop = !before || before.wide
    const atBottom = !after || after.wide
    const classes = ['nl-row', atTop ? 'nl-row-top' : '', atBottom ? 'nl-row-bottom' : ''].filter(Boolean).join(' ')
    return `<tr><td class="${classes}" style="padding:${atTop ? M.cardPadding : M.blockGap}px ${M.cardPadding}px `
      + `${atBottom ? M.cardPadding : 0}px ${M.cardPadding}px;">${row.html}</td></tr>`
  }).join('')
}

const renderFooter = (draw: Draw): string => {
  const { context, style } = draw
  const words = newsletterFooterWordsFor(context.language, context.teamName)
  const color = newsletterFooterColor(style)
  const link = (url: string | null, label: string) =>
    `<a href="${url ? esc(url) : '#'}" style="color:${color};text-decoration:underline;">${esc(label)}</a>`
  const address = context.postalAddress.trim()
    ? `<div>${context.postalAddress.trim().split(/\r?\n/).map((line) => esc(line)).join('<br>')}</div>` : ''
  const subscriber = context.subscriberFooter
  if (subscriber) {
    return `<tr><td align="center" style="padding:${M.pagePadding}px 16px 0 16px;font-family:${esc(draw.stack)};`
      + `font-size:${M.footer.fontSize}px;line-height:${M.footer.lineHeight};color:${color};">`
      + `<div>${esc(subscriber.because)}</div><div>${link(subscriber.stopUrl, subscriber.stop)}</div>${address}</td></tr>`
  }
  return `<tr><td align="center" style="padding:${M.pagePadding}px 16px 0 16px;font-family:${esc(draw.stack)};`
    + `font-size:${M.footer.fontSize}px;line-height:${M.footer.lineHeight};color:${color};">`
    + `<div>${esc(words.because)}</div>`
    + `<div>${link(context.unsubscribeUrl, words.unsubscribe)} &nbsp;&middot;&nbsp; `
    + `${link(context.unsubscribeAllUrl, words.unsubscribeAll)}</div>${address}</td></tr>`
}

/** What a narrow screen changes: the margins, and what columns and cards do. */
const phoneStyles = (): string[] => [
  `@media (max-width:${M.width + 20}px){`,
  `.nl-row{padding-left:${M.cardPaddingPhone}px !important;padding-right:${M.cardPaddingPhone}px !important;}`,
  `.nl-row-top{padding-top:${M.cardPaddingPhone}px !important;}`,
  `.nl-row-bottom{padding-bottom:${M.cardPaddingPhone}px !important;}`,
  '.nl-col{display:block !important;width:100% !important;padding:0 !important;}',
  `.nl-col-gap{padding-bottom:${M.blockGap}px !important;}`,
  '.nl-gap-none{display:none !important;}',
  '.nl-col .nl-pic,.nl-col .nl-pic img{max-width:100% !important;}',
  `.nl-cell{box-sizing:border-box;padding:${M.cell.padding}px !important;}`,
  `.nl-gap{display:block !important;width:100% !important;height:${M.blockGap}px !important;}`,
  '.nl-col-pair{display:inline-block !important;width:50% !important;box-sizing:border-box;'
    + `padding:0 ${M.blockGap / 4}px ${M.blockGap}px ${M.blockGap / 4}px !important;vertical-align:top;}`,
  `.nl-box{padding-left:${M.cardPaddingPhone}px !important;padding-right:${M.cardPaddingPhone}px !important;}`,
  `.nl-display{font-size:${M.heading.displayPhone}px !important;}`,
  `.nl-giant{font-size:${M.heading.giantPhone}px !important;}`,
  '}',
]

/** The whole message a mail app renders. */
export const renderNewsletterHtml = (document: NewsletterEmailDocument, context: NewsletterRenderContext): string => {
  const style = document.root.props
  const draw = drawFor(context, style)
  const heading = style.headingFontFamily && style.headingFontFamily !== style.fontFamily
    ? style.headingFontFamily : null
  const fonts = [style.fontFamily, ...(heading ? [heading] : [])]
    .map((family) => context.fontStylesheet?.(family) ?? newsletterFontHref(family))
    .filter((href): href is string => href !== null)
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
    ...phoneStyles(),
    '</style></head>',
    `<body style="margin:0;padding:0;background:${style.backgroundColor};">`,
    preheader,
    `<table ${TABLE} width="100%" bgcolor="${style.backgroundColor}" style="background:${style.backgroundColor};">`,
    `<tr><td align="center" style="padding:${M.pagePadding}px 12px;">`,
    `<table ${TABLE} width="${M.width}" style="width:100%;max-width:${M.width}px;">`,
    `<tr><td class="nl-card" bgcolor="${draw.surface}" style="background:${draw.surface};border-radius:${M.cardRadius}px;`
    + `font-family:${esc(draw.stack)};color:${style.textColor};">`,
    `<table ${TABLE} width="100%">${renderCard(document.content, draw, inner)}</table>`,
    '</td></tr>',
    renderFooter(draw),
    '</table></td></tr></table>',
    pixel,
    '</body></html>',
  ].filter((line) => line.length > 0).join('\n')
}

/** A preview's context: nothing counted, nothing unsubscribed, links as they were written. */
export const newsletterPreviewContext = (
  input: Pick<NewsletterRenderContext, 'assetOrigin' | 'fontStylesheet' | 'language' | 'logoUrl' | 'missingPictureUrl'
    | 'pictureUrl' | 'postalAddress' | 'previewText' | 'smallStockPictures' | 'subject' | 'teamName'>,
): NewsletterRenderContext => ({
  ...input,
  openPixelUrl: null,
  showUnlinkedSocial: true,
  trackLink: (url) => url,
  unsubscribeAllUrl: null,
  unsubscribeUrl: null,
})
