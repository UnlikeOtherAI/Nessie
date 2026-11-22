import { NEWSLETTER_EMAIL_METRICS as M } from './newsletter-email.js'
import {
  NL_TABLE as TABLE,
  alignedCell as aligned,
  buttonTable,
  drawOn,
  headingFamily,
  htmlLines,
  linkHref,
  pictureSource,
  pictureTag,
  portraitTag,
  trackedLink,
  type NewsletterDraw as Draw,
} from './newsletter-email-draw.js'
import {
  NEWSLETTER_ELEMENT_METRICS as E,
  drawBadge,
  drawCoupon,
  drawEvent,
  drawFaq,
  drawFeature,
  drawMenu,
  drawPrice,
  drawProgress,
  drawRating,
  drawStat,
  drawSteps,
  drawTable,
  priceWords,
} from './newsletter-email-elements-data.js'
import type {
  NEWSLETTER_HERO_SHADES,
  NewsletterElementBlock,
  NewsletterElementOf as Of,
} from './newsletter-email-elements.js'
import {
  newsletterAccentOn,
  newsletterFaintColor,
  newsletterLuminance,
  newsletterPictureRadius,
  newsletterQuietColor,
} from './newsletter-email-look.js'
import { escapeNewsletterHtml as esc } from './newsletter-email-text.js'
import { NEWSLETTER_STOCK_SLOTS, parseNewsletterStockId } from './newsletter-stock.js'

export { NEWSLETTER_ELEMENT_METRICS } from './newsletter-email-elements-data.js'

/**
 * The elements that show pictures or hold several things — a hero, a film, a
 * gallery, a person, a quotation, things for sale, plans — and the one door
 * every element is drawn through (`drawNewsletterElement`).
 */

const quiet = (draw: Draw): string => newsletterQuietColor(draw.text, draw.surface)
const cssUrl = (src: string): string => esc(src).replaceAll("'", '%27')

/** A picture as a cell's background, with a veil between it and what is drawn over it. */
const pictured = (input: {
  align: 'center' | 'left' | 'right'
  base: string
  height: number
  inner: string
  padding: number
  radius: number
  src: string | null
  valign?: 'bottom' | 'middle' | 'top' | undefined
  veil: string
}): string =>
  `<table ${TABLE} width="100%"${input.src ? ` background="${esc(input.src)}"` : ''} bgcolor="${input.base}" `
  + `style="background-color:${input.base};${input.src
    ? `background-image:url('${cssUrl(input.src)}');background-position:center;background-size:cover;` : ''}`
  + `border-collapse:separate;border-radius:${input.radius}px;"><tr><td height="${input.height}" valign="${input.valign ?? 'middle'}" `
  + `align="${input.align}" style="height:${input.height}px;padding:${input.padding}px;background-color:${input.veil};`
  + `border-radius:${input.radius}px;text-align:${input.align};">${input.inner}</td></tr></table>`

export const NEWSLETTER_HERO_INK = { dark: '#ffffff', light: '#111827' } as const
export const NEWSLETTER_HERO_BASE = { dark: '#111827', light: '#f3f4f6' } as const
/** The veil a Hero is drawn with: its own, or the one that suits the surface it sits on. */
export const newsletterHeroShade = (shade: (typeof NEWSLETTER_HERO_SHADES)[number], surface: string): 'dark' | 'light' =>
  (shade === 'auto' ? (newsletterLuminance(surface) < 0.4 ? 'dark' : 'light') : shade)

const drawHero = ({ props }: Of<'Hero'>, draw: Draw, flush: boolean): string => {
  const shade = newsletterHeroShade(props.shade, draw.surface)
  const ink = NEWSLETTER_HERO_INK[shade]
  const base = NEWSLETTER_HERO_BASE[shade]
  const alpha = E.hero.veil[props.strength ?? 'md']
  const large = props.height !== 'sm'
  const type = M.heading[large ? 'display' : 'h1']
  const eyebrow = props.eyebrow?.trim()
    ? `<div style="margin:0 0 10px 0;font-size:${M.text.sizes.sm}px;font-weight:700;letter-spacing:0.08em;`
      + `line-height:1.4;text-transform:uppercase;color:${ink};">${esc(props.eyebrow)}</div>` : ''
  const heading = props.heading.trim()
    ? `<h1${large ? ' class="nl-display"' : ''} style="margin:0;${headingFamily(draw)}font-size:${type.fontSize}px;`
      + `line-height:${type.lineHeight};font-weight:700;color:${ink};">${esc(props.heading)}</h1>` : ''
  const text = props.text.trim()
    ? `<div style="margin:12px 0 0 0;font-size:${M.text.sizes.lg}px;line-height:1.5;color:${ink};">${htmlLines(props.text)}</div>` : ''
  // The button is the words' own colour, so it shows over any picture.
  const button = props.buttonLabel.trim()
    ? `<div style="margin:20px 0 0 0;">${aligned(props.align,
      buttonTable({ color: ink, label: props.buttonLabel, url: props.buttonUrl }, { ...draw, surface: base, text: ink }))}</div>` : ''
  return pictured({
    align: props.align, base, height: E.hero.height[props.height], inner: `${eyebrow}${heading}${text}${button}`,
    padding: flush ? M.cardPadding : 24, radius: flush ? 0 : M.cardRadius, src: pictureSource(props, draw),
    valign: props.position,
    veil: shade === 'dark' ? `rgba(17,24,39,${alpha})` : `rgba(255,255,255,${alpha})`,
  })
}

const drawVideo = ({ props }: Of<'Video'>, draw: Draw, available: number): string => {
  const play = `<table ${TABLE} align="center" style="border-collapse:separate;margin:0 auto;"><tr><td width="64" `
    + 'height="64" align="center" valign="middle" bgcolor="#ffffff" style="width:64px;height:64px;border-radius:32px;'
    + 'background:#ffffff;color:#111827;font-size:24px;line-height:64px;">&#9654;&#xFE0E;</td></tr></table>'
  const inner = props.url.trim()
    ? `<a href="${linkHref(props.url, draw)}" target="_blank" style="display:block;text-decoration:none;">${play}</a>` : play
  const frame = pictured({
    align: 'center', base: '#111827', height: Math.round(available * 9 / 16), inner, padding: 0,
    radius: newsletterPictureRadius(props.corners, false), src: pictureSource(props, draw), veil: 'rgba(17,24,39,0.25)',
  })
  return props.caption.trim()
    ? `${frame}<div style="margin:8px 0 0 0;font-size:${M.text.sizes.sm}px;line-height:1.5;text-align:center;color:${quiet(draw)};">`
      + `${esc(props.caption)}</div>` : frame
}

const GALLERY_GAP = 8

const drawGallery = ({ props }: Of<'Gallery'>, draw: Draw, available: number): string => {
  const pictures = props.pictures.flatMap((picture) => {
    const src = pictureSource(picture, draw)
    return src ? [{ ...picture, src }] : []
  })
  if (pictures.length === 0) return ''
  const radius = newsletterPictureRadius(props.corners, false)
  const half = GALLERY_GAP / 2
  // A gap is a cell of its own, so every picture in a row is exactly as wide as the next.
  const gapShare = (GALLERY_GAP / Math.max(available, 1)) * 100
  const gapCell = `<td width="${gapShare.toFixed(2)}%" style="width:${gapShare.toFixed(2)}%;font-size:0;line-height:0;">&nbsp;</td>`
  const row = (items: typeof pictures): string => {
    const share = ((100 - gapShare * (items.length - 1)) / items.length).toFixed(2)
    const width = Math.floor((available - GALLERY_GAP * (items.length - 1)) / items.length)
    return `<table ${TABLE} width="100%"><tr>${items.map((picture) =>
      `<td width="${share}%" valign="top" style="width:${share}%;">${pictureTag({
        alt: picture.alt, radius, src: picture.src, width,
        ...(picture.link.trim() ? { href: trackedLink(picture.link, draw) } : {}),
      })}</td>`).join(gapCell)}</tr></table>`
  }
  if (props.layout === 'masonry') {
    // Each picture goes to the shortest column so far; a stock picture's shape is known, another's taken as square.
    const stacks = Array.from({ length: pictures.length >= 6 ? 3 : 2 },
      () => ({ height: 0, items: [] as typeof pictures }))
    for (const picture of pictures) {
      const stack = stacks.reduce((shortest, candidate) => (candidate.height < shortest.height ? candidate : shortest))
      const slot = picture.pictureId ? null : parseNewsletterStockId(picture.stockId ?? '')?.slot
      stack.items.push(picture)
      stack.height += slot ? NEWSLETTER_STOCK_SLOTS[slot].height / NEWSLETTER_STOCK_SLOTS[slot].width : 1
    }
    const share = (100 / stacks.length).toFixed(2)
    const width = Math.floor((available - GALLERY_GAP * (stacks.length - 1)) / stacks.length)
    return `<table ${TABLE} width="100%"><tr>${stacks.map((stack, index) =>
      `<td width="${share}%" valign="top" style="width:${share}%;padding:0 ${index === stacks.length - 1 ? 0 : half}px 0 `
      + `${index === 0 ? 0 : half}px;">${stack.items.map((picture, at) =>
        `<div style="margin:${at === 0 ? 0 : GALLERY_GAP}px 0 0 0;">${pictureTag({
          alt: picture.alt, radius, src: picture.src, width,
          ...(picture.link.trim() ? { href: trackedLink(picture.link, draw) } : {}),
        })}</div>`).join('')}</td>`).join('')}</tr></table>`
  }
  const rows = props.layout === 'row' ? [pictures]
    : props.layout === 'feature' ? [pictures.slice(0, 1), pictures.slice(1)]
      : pictures.flatMap((_picture, index) => (index % 2 === 0 ? [pictures.slice(index, index + 2)] : []))
  const drawn = rows.filter((items) => items.length > 0).map(row)
  return `<table ${TABLE} width="100%">${drawn.map((html, index) =>
    `<tr><td style="padding:0 0 ${index === drawn.length - 1 ? 0 : GALLERY_GAP}px 0;">${html}</td></tr>`).join('')}</table>`
}

const drawPerson = ({ props }: Of<'Person'>, draw: Draw): string => {
  const size = E.portrait[props.size ?? 'md']
  const src = pictureSource(props, draw, false)
  const words = `<div style="font-size:${M.text.fontSize}px;font-weight:700;line-height:1.3;">${esc(props.name)}</div>`
    + `${props.role.trim() ? `<div style="font-size:${M.text.sizes.sm}px;line-height:1.4;color:${quiet(draw)};">${esc(props.role)}</div>` : ''}`
    + `${props.text.trim() ? `<div style="margin:6px 0 0 0;font-size:14px;line-height:1.5;">${htmlLines(props.text)}</div>` : ''}`
  if (props.layout === 'stacked') {
    return `<div style="text-align:${props.align};">${src ? aligned(props.align, portraitTag(src, props.name, size)) : ''}`
      + `<div style="margin:${src ? 10 : 0}px 0 0 0;">${words}</div></div>`
  }
  return aligned(props.align, `<table ${TABLE}><tr>`
    + `${src ? `<td width="${size}" valign="middle" style="width:${size}px;">${portraitTag(src, props.name, size)}</td>` : ''}`
    + `<td valign="middle" style="padding:0 0 0 ${src ? 14 : 0}px;text-align:left;">${words}</td></tr></table>`)
}

const drawQuote = ({ props }: Of<'Quote'>, draw: Draw): string => {
  const inside = props.background ? drawOn(draw, props.background) : draw
  const mark = props.markColor ?? newsletterAccentOn(draw.style, inside.surface, inside.text)
  const src = pictureSource(props, draw, false)
  const who = [props.name.trim() ? `<span style="font-weight:700;">${esc(props.name)}</span>` : '',
    props.role.trim() ? `<span style="color:${quiet(inside)};">${esc(props.role)}</span>` : ''].filter(Boolean).join('<br>')
  const by = who || src ? `<div style="margin:14px 0 0 0;">${aligned(props.align, `<table ${TABLE}><tr>`
    + `${src ? `<td width="48" valign="middle" style="width:48px;">${portraitTag(src, props.name, 48)}</td>` : ''}`
    + `<td valign="middle" style="padding:0 0 0 ${src ? 12 : 0}px;font-size:14px;line-height:1.4;text-align:left;">${who}</td>`
    + '</tr></table>')}</div>` : ''
  const body = `<div style="text-align:${props.align};"><div style="font-family:Georgia,'Times New Roman',serif;`
    + `font-size:44px;line-height:0.8;color:${mark};">&ldquo;</div>`
    + `<div style="margin:6px 0 0 0;font-size:${E.quote[props.size ?? 'md']}px;line-height:1.45;font-style:italic;">`
    + `${htmlLines(props.text)}</div>${by}</div>`
  if (!props.background) return body
  return `<table ${TABLE} width="100%" style="border-collapse:separate;"><tr><td bgcolor="${props.background}" `
    + `style="background:${props.background};border-radius:${M.box.radius}px;padding:${M.box.paddingX}px;color:${inside.text};">`
    + `${body}</td></tr></table>`
}

type Item = Of<'Products'>['props']['items'][number]
type Sale = { background?: string | undefined; layout: 'side' | 'stacked'; look?: 'filled' | 'outline' | undefined }

/** One thing for sale: its picture, name, price and button, on a card of its own when it has a colour. */
const productCard = (item: Item, sale: Sale, draw: Draw, available: number): string => {
  const inside = sale.background ? drawOn(draw, sale.background) : draw
  const room = available - (sale.background ? M.cell.padding * 2 : 0)
  const src = pictureSource(item, draw)
  const side = sale.layout === 'side'
  const width = side ? Math.round(room * 0.4) : room
  const picture = src ? pictureTag({
    alt: item.alt, radius: M.pictureRadius, src, width,
    ...(item.buttonUrl.trim() ? { href: trackedLink(item.buttonUrl, draw) } : {}),
  }) : ''
  const words = `<div style="${headingFamily(inside)}font-size:${M.text.fontSize}px;font-weight:700;line-height:1.3;">${esc(item.name)}</div>`
    + `${item.price.trim() ? `<div style="margin:4px 0 0 0;">${priceWords({ align: 'left', amount: item.price, note: '', size: 18, was: item.was }, inside)}</div>` : ''}`
    + `${item.text.trim() ? `<div style="margin:6px 0 0 0;font-size:14px;line-height:1.5;">${htmlLines(item.text)}</div>` : ''}`
    + `${item.buttonLabel.trim() ? `<div style="margin:12px 0 0 0;">${buttonTable({
      label: item.buttonLabel, look: sale.look, size: 'sm', url: item.buttonUrl, width: side ? 'auto' : 'full',
    }, inside)}</div>` : ''}`
  const body = side
    ? `<table ${TABLE} width="100%"><tr>${picture ? `<td class="nl-col nl-col-gap" width="40%" valign="top" style="width:40%;padding:0 ${M.blockGap}px 0 0;">${picture}</td>` : ''}`
      + `<td class="nl-col" valign="middle">${words}</td></tr></table>`
    : `${picture}<div style="margin:${picture ? 10 : 0}px 0 0 0;">${words}</div>`
  if (!sale.background) return body
  return `<table ${TABLE} width="100%" style="border-collapse:separate;"><tr><td bgcolor="${sale.background}" `
    + `style="background:${sale.background};border-radius:${M.cell.radius}px;padding:${M.cell.padding}px;color:${inside.text};">`
    + `${body}</td></tr></table>`
}

const drawProducts = ({ props }: Of<'Products'>, draw: Draw, available: number): string => {
  const items = props.items.filter((item) => item.name.trim() || item.pictureId || item.stockId)
  if (items.length === 0) return ''
  const across = props.perRow
  const pixels = (available - M.columnGap * (across - 1)) / across
  const percent = (width: number) => `${Math.round(width / available * 10000) / 100}%`
  const pair = props.phone === 'pair'
  // Side by side each card is its cell, so every card in a row is as tall as the tallest; two across on a
  // phone the cells are spaced by their own padding, so the card is drawn inside its cell instead.
  const onCell = props.background && !pair ? props.background : undefined
  const inside = onCell ? drawOn(draw, onCell) : draw
  const sale: Sale = { background: onCell ? undefined : props.background, layout: 'stacked', look: props.look }
  const gap = `<td class="${pair ? 'nl-gap-none' : 'nl-gap'}" width="${percent(M.columnGap)}" style="width:${percent(M.columnGap)};`
    + 'font-size:0;line-height:0;">&nbsp;</td>'
  const rows: string[] = []
  for (let start = 0; start < items.length; start += across) {
    const cells = Array.from({ length: across }, (_unused, index) => {
      const item = items[start + index]
      const card = item && onCell
        ? ` bgcolor="${onCell}" style="width:${percent(pixels)};background:${onCell};border-radius:${M.cell.radius}px;`
          + `padding:${M.cell.padding}px;color:${inside.text};"`
        : ` style="width:${percent(pixels)};"`
      return `<td class="${pair ? 'nl-col-pair' : `nl-col${onCell ? ' nl-cell' : ''}`}" width="${percent(pixels)}" valign="top"${card}>`
        + `${item ? productCard(item, sale, inside, Math.round(pixels) - (onCell ? M.cell.padding * 2 : 0)) : ''}</td>`
    })
    rows.push(`<table ${TABLE} width="100%" style="border-collapse:separate;"><tr>${cells.join(gap)}</tr></table>`)
  }
  return `<table ${TABLE} width="100%">${rows.map((html, index) =>
    `<tr><td style="padding:0 0 ${index === rows.length - 1 ? 0 : M.blockGap}px 0;">${html}</td></tr>`).join('')}</table>`
}

const drawPricing = ({ props }: Of<'Pricing'>, draw: Draw, available: number): string => {
  const plans = props.plans.filter((plan) => plan.name.trim() || plan.price.trim())
  if (plans.length === 0) return ''
  const colour = props.color ?? newsletterAccentOn(draw.style, draw.surface, draw.text, 3)
  const rule = newsletterFaintColor(draw.text, draw.surface)
  const pixels = (available - M.columnGap * (plans.length - 1)) / plans.length
  const percent = (width: number) => `${Math.round(width / available * 10000) / 100}%`
  const share = percent(pixels)
  const cells = plans.map((plan) => {
    const features = plan.features.split(/\r?\n/).map((feature) => feature.trim()).filter(Boolean).map((feature) =>
      `<div style="margin:6px 0 0 0;font-size:14px;line-height:1.45;"><span style="color:${colour};font-weight:700;">`
      + `&#10003;</span>&nbsp; ${esc(feature)}</div>`).join('')
    const button = plan.buttonLabel.trim() ? `<div style="margin:14px 0 0 0;">${buttonTable({
      color: colour, label: plan.buttonLabel, look: plan.featured ? 'filled' : 'outline', url: plan.buttonUrl, width: 'full',
    }, draw)}</div>` : ''
    return `<td class="nl-col nl-cell" width="${share}" valign="top" style="width:${share};`
      + `border:${plan.featured ? `2px solid ${colour}` : `1px solid ${rule}`};border-radius:${M.cell.radius}px;`
      + `padding:${M.cell.padding}px;"><div style="${headingFamily(draw)}font-size:15px;font-weight:700;line-height:1.3;">${esc(plan.name)}</div>`
      + `<div style="margin:6px 0 0 0;">${priceWords({ align: 'left', amount: plan.price, note: plan.period, size: E.price.md, was: '' }, draw)}</div>`
      + `${features}${button}</td>`
  })
  const gap = `<td class="nl-gap" width="${percent(M.columnGap)}" style="width:${percent(M.columnGap)};font-size:0;`
    + 'line-height:0;">&nbsp;</td>'
  return `<table ${TABLE} width="100%" style="border-collapse:separate;"><tr>${cells.join(gap)}</tr></table>`
}

/** One element as the sent email draws it. `flush`: it fills a place with no margins, so a hero meets the edges. */
export const drawNewsletterElement = (
  entry: NewsletterElementBlock,
  draw: Draw,
  available: number,
  flush: boolean,
): string => {
  switch (entry.type) {
    case 'Hero': return drawHero(entry, draw, flush)
    case 'Quote': return drawQuote(entry, draw)
    case 'Person': return drawPerson(entry, draw)
    case 'Stat': return drawStat(entry, draw)
    case 'Badge': return drawBadge(entry, draw)
    case 'Menu': return drawMenu(entry, draw)
    case 'Steps': return drawSteps(entry, draw)
    case 'Table': return drawTable(entry, draw)
    case 'Coupon': return drawCoupon(entry, draw)
    case 'Rating': return drawRating(entry, draw)
    case 'Event': return drawEvent(entry, draw)
    case 'Gallery': return drawGallery(entry, draw, available)
    case 'Video': return drawVideo(entry, draw, available)
    case 'Feature': return drawFeature(entry, draw)
    case 'Progress': return drawProgress(entry, draw)
    case 'Faq': return drawFaq(entry, draw)
    case 'Price': return drawPrice(entry, draw)
    case 'Pricing': return drawPricing(entry, draw, available)
    case 'Product': return productCard(entry.props, entry.props, draw, available)
    case 'Products': return drawProducts(entry, draw, available)
  }
}

/** One element for a reader whose mail app shows no HTML: a line a thing, links written out. */
export const newsletterElementLines = (entry: NewsletterElementBlock, tracked: (url: string) => string): string[] => {
  const pressed = (label: string, url: string) => (url.trim() ? [`${label.trim() || url.trim()}: ${tracked(url)}`] : [])
  const lines = ((): string[] => {
    switch (entry.type) {
      case 'Hero': return [entry.props.heading, entry.props.text, ...pressed(entry.props.buttonLabel, entry.props.buttonUrl)]
      case 'Quote': return [`“${entry.props.text.trim()}”`, [entry.props.name, entry.props.role].filter((word) => word.trim()).join(', ')]
      case 'Person': return [[entry.props.name, entry.props.role].filter((word) => word.trim()).join(', '), entry.props.text]
      case 'Stat': return [`${entry.props.value} ${entry.props.label}`]
      case 'Badge': return [entry.props.text]
      case 'Menu': return entry.props.links.flatMap((link) => pressed(link.label, link.url))
      case 'Steps': return entry.props.items.map((item, index) => `${index + 1}. ${[item.title, item.text].filter((word) => word.trim()).join(' — ')}`)
      case 'Table': return entry.props.rows.map((row) => `${row.label}: ${row.value}${row.note?.trim() ? ` (${row.note})` : ''}`)
      case 'Coupon': return [entry.props.title, entry.props.code, entry.props.note]
      case 'Rating': return [`${'★'.repeat(entry.props.stars)}${'☆'.repeat(5 - entry.props.stars)} ${entry.props.text}`]
      case 'Event': return [`${entry.props.day} ${entry.props.month}: ${entry.props.title}`, entry.props.details]
      case 'Gallery': return entry.props.pictures.flatMap((picture) => pressed(picture.alt, picture.link))
      case 'Video': return pressed(entry.props.caption || entry.props.alt, entry.props.url)
      case 'Feature': return [entry.props.title, entry.props.text]
      case 'Progress': return [`${entry.props.label}: ${entry.props.value}% ${entry.props.caption}`]
      case 'Faq': return entry.props.items.flatMap((item) => [item.question, item.answer])
      case 'Price': return [[entry.props.amount, entry.props.note].filter((word) => word.trim()).join(' ')]
      case 'Pricing': return entry.props.plans.flatMap((plan) => [
        `${plan.name}: ${plan.price} ${plan.period}`, plan.features, ...pressed(plan.buttonLabel, plan.buttonUrl),
      ])
      case 'Product': return [`${entry.props.name}: ${entry.props.price}`, entry.props.text, ...pressed(entry.props.buttonLabel, entry.props.buttonUrl)]
      case 'Products': return entry.props.items.flatMap((item) => [
        `${item.name}: ${item.price}`, item.text, ...pressed(item.buttonLabel, item.buttonUrl),
      ])
    }
  })()
  return lines.map((text) => text.trim()).filter((text) => text.length > 0)
}
