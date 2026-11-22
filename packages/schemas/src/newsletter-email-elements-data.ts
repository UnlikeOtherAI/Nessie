import { NEWSLETTER_EMAIL_METRICS as M } from './newsletter-email.js'
import {
  NL_TABLE as TABLE,
  alignedCell as aligned,
  drawOn,
  headingFamily,
  htmlLines,
  linkHref,
  type NewsletterDraw as Draw,
} from './newsletter-email-draw.js'
import type { NewsletterElementOf as Of } from './newsletter-email-elements.js'
import {
  newsletterAccentOn,
  newsletterFaintColor,
  newsletterQuietColor,
  newsletterReadableOn,
} from './newsletter-email-look.js'
import { escapeNewsletterHtml as esc } from './newsletter-email-text.js'

/**
 * The elements that are words and shapes — a number, a label, a list, a
 * table, a voucher — drawn as the sent email draws them. Every colour nobody
 * chose is worked out from where the element sits, as a block's is.
 */

export const NEWSLETTER_ELEMENT_METRICS = {
  badge: { fontSize: 11, paddingX: 10, paddingY: 4 },
  coupon: { codeSize: 28, padding: 20 },
  event: { leaf: 72 },
  feature: { tile: 44 },
  // At `md` the veil keeps a line of body text readable over a white picture; `sm` is for a headline alone.
  hero: { height: { lg: 420, md: 320, sm: 220, xl: 560 }, veil: { lg: 0.75, md: 0.62, sm: 0.45 } },
  marker: 32,
  portrait: { lg: 96, md: 72, sm: 48 },
  price: { lg: 44, md: 32, sm: 22 },
  quote: { lg: 26, md: 20, sm: 16 },
  progress: 12,
  rating: { lg: 34, md: 26, sm: 20 },
  stat: { lg: 56, md: 40, sm: 28 },
} as const
const E = NEWSLETTER_ELEMENT_METRICS

const quiet = (draw: Draw): string => newsletterQuietColor(draw.text, draw.surface)
const line = (draw: Draw): string => newsletterFaintColor(draw.text, draw.surface)
/** A mark's colour: the block's own, else the accent where it stands off the surface. */
const mark = (own: string | undefined, draw: Draw, needed = 1.5): string =>
  own ?? newsletterAccentOn(draw.style, draw.surface, draw.text, needed)

export const drawStat = ({ props }: Of<'Stat'>, draw: Draw): string =>
  `<div style="text-align:${props.align};"><div style="${headingFamily(draw)}font-size:${E.stat[props.size ?? 'md']}px;`
  + `line-height:1.1;font-weight:700;${props.color ? `color:${props.color};` : ''}">${esc(props.value)}</div>`
  + `<div style="margin:4px 0 0 0;font-size:${M.text.sizes.sm}px;line-height:1.4;">${esc(props.label)}</div></div>`

export const drawBadge = ({ props }: Of<'Badge'>, draw: Draw): string => {
  const outline = props.look === 'outline'
  const colour = mark(props.color, draw, outline ? 4.5 : 1.5)
  const face = outline
    ? `border:1px solid ${colour};color:${colour};`
    : `background:${colour};color:${newsletterReadableOn(colour)};`
  return aligned(props.align, `<table ${TABLE} style="border-collapse:separate;"><tr><td style="${face}`
    + `border-radius:${props.shape === 'square' ? 4 : 999}px;padding:${E.badge.paddingY}px ${E.badge.paddingX}px;`
    + `font-size:${E.badge.fontSize}px;font-weight:700;letter-spacing:0.08em;line-height:1.4;text-transform:uppercase;">`
    + `${esc(props.text)}</td></tr></table>`)
}

const SEPARATORS = { dot: ' &nbsp;&middot;&nbsp; ', none: ' &nbsp;&nbsp;&nbsp; ', pipe: ' &nbsp;|&nbsp; ' } as const

export const drawMenu = ({ props }: Of<'Menu'>, draw: Draw): string => {
  const links = props.links.filter((link) => link.label.trim())
  if (links.length === 0) return ''
  const colour = props.color ?? draw.text
  const size = props.size === 'sm' ? M.text.sizes.sm : props.size === 'lg' ? M.text.sizes.lg : 15
  return `<div style="text-align:${props.align};font-size:${size}px;line-height:1.9;font-weight:600;color:${colour};">`
    + links.map((link) => `<a href="${link.url.trim() ? linkHref(link.url, draw) : '#'}" target="_blank" `
      + `style="color:${colour};text-decoration:none;white-space:nowrap;">${esc(link.label)}</a>`)
      .join(SEPARATORS[props.separator ?? 'dot']) + '</div>'
}

export const drawSteps = ({ props }: Of<'Steps'>, draw: Draw): string => {
  const items = props.items.filter((item) => item.title.trim() || item.text.trim())
  if (items.length === 0) return ''
  const colour = mark(props.color, draw)
  const size = E.marker
  const marker = (index: number): string => (props.marker === 'dot'
    ? `<table ${TABLE} style="border-collapse:separate;"><tr><td width="10" height="10" style="width:10px;height:10px;`
      + `border-radius:5px;background:${colour};font-size:0;line-height:0;">&nbsp;</td></tr></table>`
    : `<table ${TABLE} style="border-collapse:separate;"><tr><td width="${size}" height="${size}" align="center" `
      + `valign="middle" style="width:${size}px;height:${size}px;border-radius:${size / 2}px;background:${colour};`
      + `color:${newsletterReadableOn(colour)};font-size:14px;font-weight:700;line-height:${size}px;">`
      + `${props.marker === 'check' ? '&#10003;' : index + 1}</td></tr></table>`)
  const column = props.marker === 'dot' ? 10 : size
  const rows = items.map((item, index) => {
    const below = index === items.length - 1 ? 0 : M.blockGap
    return `<tr><td width="${column}" valign="top" style="width:${column}px;padding:${props.marker === 'dot' ? 7 : 0}px 0 ${below}px 0;">`
      + `${marker(index)}</td><td valign="top" style="padding:${props.marker === 'dot' ? 0 : 4}px 0 ${below}px 12px;">`
      + `${item.title.trim() ? `<div style="${headingFamily(draw)}font-size:${M.text.fontSize}px;font-weight:700;line-height:1.4;">${esc(item.title)}</div>` : ''}`
      + `${item.text.trim() ? `<div style="margin:2px 0 0 0;font-size:14px;line-height:1.5;">${htmlLines(item.text)}</div>` : ''}`
      + '</td></tr>'
  })
  return `<table ${TABLE} width="100%">${rows.join('')}</table>`
}

export const drawTable = ({ props }: Of<'Table'>, draw: Draw): string => {
  const rows = props.rows.filter((row) => row.label.trim() || row.value.trim())
  if (rows.length === 0) return ''
  const look = props.look ?? 'lines'
  const rule = line(draw)
  const stripe = newsletterFaintColor(draw.text, draw.surface, 0.94)
  const side = look === 'striped' ? 12 : 0
  const header = props.header && (props.header.label.trim() || props.header.value.trim())
    ? `<tr><td style="padding:0 ${side}px 8px ${side}px;font-size:${E.badge.fontSize}px;font-weight:700;letter-spacing:0.08em;`
      + `text-transform:uppercase;color:${quiet(draw)};">${esc(props.header.label)}</td><td align="right" `
      + `style="padding:0 ${side}px 8px 12px;font-size:${E.badge.fontSize}px;font-weight:700;letter-spacing:0.08em;`
      + `text-transform:uppercase;color:${quiet(draw)};">${esc(props.header.value)}</td></tr>` : ''
  const body = rows.map((row, index) => {
    const total = props.total === true && index === rows.length - 1
    const top = look === 'plain' ? '' : total ? `border-top:2px solid ${draw.text};`
      : look === 'lines' ? `border-top:1px solid ${rule};` : ''
    const fill = look === 'striped' && index % 2 === 0 && !total ? `background:${stripe};` : ''
    const cell = `padding:10px ${side}px;${top}${fill}font-size:15px;line-height:1.4;${total ? 'font-weight:700;' : ''}`
    return `<tr><td valign="top" style="${cell}">${esc(row.label)}`
      + `${row.note?.trim() ? `<div style="font-size:${M.text.sizes.sm}px;font-weight:400;color:${quiet(draw)};">${esc(row.note)}</div>` : ''}`
      + `</td><td valign="top" align="right" style="${cell}padding-left:12px;font-weight:${total ? 700 : 600};white-space:nowrap;">`
      + `${esc(row.value)}</td></tr>`
  })
  return `<table ${TABLE} width="100%">${header}${body.join('')}</table>`
}

export const drawCoupon = ({ props }: Of<'Coupon'>, draw: Draw): string => {
  const inside = props.background ? drawOn(draw, props.background) : draw
  const colour = mark(props.color, inside, 3)
  return `<table ${TABLE} width="100%" style="border-collapse:separate;"><tr><td align="${props.align}" `
    + `${props.background ? `bgcolor="${props.background}" ` : ''}style="${props.background ? `background:${props.background};` : ''}`
    + `border:2px dashed ${colour};border-radius:${M.box.radius}px;padding:${E.coupon.padding}px;color:${inside.text};`
    + `text-align:${props.align};">`
    + `${props.title.trim() ? `<div style="font-size:${M.text.fontSize}px;font-weight:700;line-height:1.4;">${esc(props.title)}</div>` : ''}`
    + `<div style="margin:6px 0;font-family:Menlo,Consolas,'Courier New',monospace;font-size:${E.coupon.codeSize}px;`
    + `font-weight:700;letter-spacing:0.12em;line-height:1.3;color:${colour};">${esc(props.code)}</div>`
    + `${props.note.trim() ? `<div style="font-size:${M.text.sizes.sm}px;line-height:1.5;color:${quiet(inside)};">${htmlLines(props.note)}</div>` : ''}`
    + '</td></tr></table>'
}

export const drawRating = ({ props }: Of<'Rating'>, draw: Draw): string => {
  const size = E.rating[props.size ?? 'md']
  const colour = mark(props.color, draw, 3)
  return `<div style="text-align:${props.align};"><div style="font-size:${size}px;line-height:1.2;letter-spacing:2px;">`
    + `<span style="color:${colour};">${'&#9733;'.repeat(props.stars)}</span>`
    + `<span style="color:${newsletterFaintColor(draw.text, draw.surface, 0.7)};">${'&#9733;'.repeat(5 - props.stars)}</span></div>`
    + `${props.text.trim() ? `<div style="margin:4px 0 0 0;font-size:14px;line-height:1.5;">${htmlLines(props.text)}</div>` : ''}</div>`
}

export const drawEvent = ({ props }: Of<'Event'>, draw: Draw): string => {
  const colour = mark(props.color, draw)
  const leaf = E.event.leaf
  return `<table ${TABLE} width="100%"><tr><td width="${leaf}" valign="top" style="width:${leaf}px;">`
    + `<table ${TABLE} width="${leaf}" style="border-collapse:separate;"><tr><td align="center" bgcolor="${colour}" `
    + `style="background:${colour};color:${newsletterReadableOn(colour)};border-radius:${M.box.radius}px ${M.box.radius}px 0 0;`
    + `padding:4px 0;font-size:${E.badge.fontSize}px;font-weight:700;letter-spacing:0.08em;line-height:1.5;`
    + `text-transform:uppercase;">${esc(props.month)}</td></tr><tr><td align="center" style="border:1px solid ${colour};`
    + `border-top:0;border-radius:0 0 ${M.box.radius}px ${M.box.radius}px;${headingFamily(draw)}font-size:28px;`
    + `font-weight:700;line-height:1.6;">${esc(props.day)}</td></tr></table></td>`
    + `<td valign="middle" style="padding:0 0 0 ${M.blockGap}px;"><div style="${headingFamily(draw)}font-size:18px;`
    + `font-weight:700;line-height:1.3;">${esc(props.title)}</div>`
    + `${props.details.trim() ? `<div style="margin:4px 0 0 0;font-size:14px;line-height:1.5;color:${quiet(draw)};">${htmlLines(props.details)}</div>` : ''}`
    + '</td></tr></table>'
}

export const drawFeature = ({ props }: Of<'Feature'>, draw: Draw): string => {
  const size = E.feature.tile
  const tile = props.color ?? newsletterFaintColor(draw.style.accentColor, draw.surface)
  const icon = `<table ${TABLE} style="border-collapse:separate;"><tr><td width="${size}" height="${size}" align="center" `
    + `valign="middle" bgcolor="${tile}" style="width:${size}px;height:${size}px;border-radius:10px;background:${tile};`
    // A character, unlike an emoji, takes a colour: the one that reads on its tile.
    + `color:${newsletterReadableOn(tile)};font-size:22px;font-weight:700;line-height:${size}px;">${esc(props.icon)}</td></tr></table>`
  const words = `<div style="${headingFamily(draw)}font-size:${M.text.fontSize}px;font-weight:700;line-height:1.4;">${esc(props.title)}</div>`
    + `${props.text.trim() ? `<div style="margin:2px 0 0 0;font-size:14px;line-height:1.5;">${htmlLines(props.text)}</div>` : ''}`
  if (props.layout === 'stacked') {
    return `<div style="text-align:${props.align};">${aligned(props.align, icon)}<div style="margin:10px 0 0 0;">${words}</div></div>`
  }
  return `<table ${TABLE} width="100%"><tr><td width="${size}" valign="top" style="width:${size}px;">${icon}</td>`
    + `<td valign="top" style="padding:0 0 0 12px;">${words}</td></tr></table>`
}

export const drawProgress = ({ props }: Of<'Progress'>, draw: Draw): string => {
  const colour = mark(props.color, draw)
  const track = line(draw)
  const height = E.progress
  const radius = height / 2
  const bar = (share: number, fill: string, corners: string) => (share <= 0 ? ''
    : `<td width="${share}%" bgcolor="${fill}" style="width:${share}%;height:${height}px;background:${fill};`
      + `border-radius:${corners};font-size:0;line-height:0;">&nbsp;</td>`)
  const done = props.value
  return `<table ${TABLE} width="100%"><tr><td style="font-size:15px;font-weight:700;line-height:1.4;">${esc(props.label)}</td>`
    + `<td align="right" style="font-size:${M.text.sizes.sm}px;line-height:1.4;color:${quiet(draw)};">${esc(props.caption)}</td></tr></table>`
    + `<table ${TABLE} width="100%" style="margin:6px 0 0 0;border-collapse:separate;"><tr>`
    + `${bar(done, colour, done >= 100 ? `${radius}px` : `${radius}px 0 0 ${radius}px`)}`
    + `${bar(100 - done, track, done <= 0 ? `${radius}px` : `0 ${radius}px ${radius}px 0`)}</tr></table>`
}

export const drawFaq = ({ props }: Of<'Faq'>, draw: Draw): string => {
  const items = props.items.filter((item) => item.question.trim())
  if (items.length === 0) return ''
  const ruled = props.look !== 'plain'
  return `<table ${TABLE} width="100%">${items.map((item, index) =>
    `<tr><td style="padding:${index === 0 ? 0 : 14}px 0 ${index === items.length - 1 ? 0 : 14}px 0;`
    + `${ruled && index > 0 ? `border-top:1px solid ${line(draw)};` : ''}">`
    + `<div style="${headingFamily(draw)}font-size:${M.text.fontSize}px;font-weight:700;line-height:1.4;">${esc(item.question)}</div>`
    + `<div style="margin:4px 0 0 0;font-size:15px;line-height:${M.text.lineHeight};">${htmlLines(item.answer)}</div></td></tr>`).join('')}</table>`
}

/** An amount with what it was before, struck through, and a word under it. */
export const priceWords = (
  input: { align: 'center' | 'left' | 'right'; amount: string; color?: string | undefined; note: string; size: number; was: string },
  draw: Draw,
): string =>
  `<div style="text-align:${input.align};"><span style="${headingFamily(draw)}font-size:${input.size}px;font-weight:700;`
  + `line-height:1.2;${input.color ? `color:${input.color};` : ''}">${esc(input.amount)}</span>`
  + `${input.was.trim() ? ` <span style="font-size:${Math.max(13, Math.round(input.size / 2))}px;color:${quiet(draw)};`
    + `text-decoration:line-through;">${esc(input.was)}</span>` : ''}`
  + `${input.note.trim() ? `<div style="margin:2px 0 0 0;font-size:${M.text.sizes.sm}px;line-height:1.4;color:${quiet(draw)};">${esc(input.note)}</div>` : ''}</div>`

export const drawPrice = ({ props }: Of<'Price'>, draw: Draw): string =>
  priceWords({ ...props, size: E.price[props.size ?? 'md'] }, draw)
