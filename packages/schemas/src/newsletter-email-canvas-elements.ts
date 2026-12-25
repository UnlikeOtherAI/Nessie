import { NEWSLETTER_EMAIL_METRICS as M } from './newsletter-email.js'
import {
  canvasBox, canvasCell, canvasRow, canvasSpace,
  type EmailCanvasEdges, type EmailCanvasNode, type EmailCanvasRow, type EmailCanvasRun, type EmailCanvasText,
} from './newsletter-email-canvas-model.js'
import {
  canvasButton, canvasLine, canvasOn, canvasPicture, canvasPortrait, canvasQuiet, canvasRuns, canvasSource,
  type CanvasAt,
} from './newsletter-email-canvas-parts.js'
import { NEWSLETTER_ELEMENT_METRICS as E } from './newsletter-email-elements-data.js'
import {
  NEWSLETTER_HERO_BASE, NEWSLETTER_HERO_INK, newsletterHeroShade,
} from './newsletter-email-elements-render.js'
import type { NewsletterElementBlock, NewsletterElementOf as Of } from './newsletter-email-elements.js'
import {
  newsletterAccentOn, newsletterFaintColor, newsletterPictureRadius, newsletterReadableOn,
} from './newsletter-email-look.js'
import { NEWSLETTER_STOCK_SLOTS, parseNewsletterStockId } from './newsletter-stock.js'

/**
 * The elements for the phone's canvas, each beside its twin in
 * `newsletter-email-elements-render.ts` and `-elements-data.ts`: the same
 * measurements, the same rules for a colour nobody chose, the same things
 * left out when they are empty.
 */

const SMALL = M.text.sizes.sm
const NOTE = { lineHeight: 1.5, size: 14 }
const LABEL = { letterSpacing: E.badge.fontSize * 0.08, size: E.badge.fontSize, uppercase: true, weight: 700 }
const TITLE = { face: 'heading', lineHeight: 1.4, size: M.text.fontSize, weight: 700 } as const

const mark = (own: string | undefined, at: CanvasAt, needed = 1.5): string =>
  own ?? newsletterAccentOn(at.style, at.surface, at.text, needed)
const edges = (y: number, x: number): EmailCanvasEdges => [y, x, y, x]
const all = (space: number): EmailCanvasEdges => edges(space, space)

/** A line that is there only when somebody wrote it, with the space above it. */
const written = (text: string, above: number, node: (text: string) => EmailCanvasNode): EmailCanvasNode[] =>
  (text.trim() ? [...(above > 0 ? [canvasSpace(above)] : []), node(text)] : [])

/** A character in the middle of a tile. */
const tile = (
  glyph: string, size: number, look: { fill: string; fontSize: number; radius: number }, at: CanvasAt,
  align: EmailCanvasText['align'] = 'left',
): EmailCanvasNode => canvasBox(
  [canvasLine(glyph, at, {
    align: 'center', color: newsletterReadableOn(look.fill), lineHeight: 1, size: look.fontSize, weight: 700,
  })],
  { fill: look.fill, minHeight: size, radius: look.radius, valign: 'middle' }, { align, width: size },
)

const hero = ({ props }: Of<'Hero'>, at: CanvasAt): EmailCanvasNode[] => {
  const shade = newsletterHeroShade(props.shade, at.surface)
  const ink = NEWSLETTER_HERO_INK[shade]
  const over: CanvasAt = { ...at, surface: NEWSLETTER_HERO_BASE[shade], text: ink }
  const large = props.height !== 'sm'
  const type = M.heading[large ? 'display' : 'h1']
  const align = props.align
  const padding = at.flush ? M.cardPadding : 24
  const eyebrow = props.eyebrow ?? ''
  return [canvasBox([
    ...written(eyebrow, 0, (text) => canvasLine(text, over, {
      align, letterSpacing: SMALL * 0.08, lineHeight: 1.4, size: SMALL, uppercase: true, weight: 700,
    })),
    ...(eyebrow.trim() ? [canvasSpace(10)] : []),
    ...written(props.heading, 0, (text) => canvasLine(text, over, {
      align, face: 'heading', lineHeight: type.lineHeight, ...(large ? { phoneSize: M.heading.displayPhone } : {}),
      size: type.fontSize, weight: 700,
    })),
    ...written(props.text, 12, (text) => canvasLine(text, over, { align, lineHeight: 1.5, size: M.text.sizes.lg })),
    ...written(props.buttonLabel, 20, (label) => canvasButton({ color: ink, label }, over, align)),
  ], {
    background: {
      source: canvasSource(props), veil: shade === 'dark' ? '#111827' : '#ffffff', veilOpacity: E.hero.veil[props.strength ?? 'md'],
    },
    fill: over.surface, minHeight: E.hero.height[props.height] + padding * 2, padding: all(padding),
    radius: at.flush ? 0 : M.cardRadius, valign: props.position ?? 'middle',
  })]
}

const video = ({ props }: Of<'Video'>, at: CanvasAt): EmailCanvasNode[] => [
  canvasBox([tile('▶\uFE0E', 64, { fill: '#ffffff', fontSize: 24, radius: 32 }, at, 'center')], {
    background: { source: canvasSource(props), veil: '#111827', veilOpacity: 0.25 }, fill: '#111827',
    minHeight: Math.round(at.available * 9 / 16), radius: newsletterPictureRadius(props.corners, false), valign: 'middle',
  }),
  ...written(props.caption, 8, (text) => canvasLine(text, at, {
    align: 'center', color: canvasQuiet(at), lineHeight: 1.5, size: SMALL,
  })),
]

const GALLERY_GAP = 8

const gallery = ({ props }: Of<'Gallery'>, at: CanvasAt): EmailCanvasNode[] => {
  const pictures = props.pictures
  if (pictures.length === 0) return []
  const radius = newsletterPictureRadius(props.corners, false)
  if (props.layout === 'masonry') {
    // Each picture goes to the shortest column so far, as in the sent email.
    const stacks = Array.from({ length: pictures.length >= 6 ? 3 : 2 },
      () => ({ height: 0, items: [] as typeof pictures }))
    for (const picture of pictures) {
      const stack = stacks.reduce((shortest, candidate) => (candidate.height < shortest.height ? candidate : shortest))
      const slot = picture.pictureId ? null : parseNewsletterStockId(picture.stockId ?? '')?.slot
      stack.items.push(picture)
      stack.height += slot ? NEWSLETTER_STOCK_SLOTS[slot].height / NEWSLETTER_STOCK_SLOTS[slot].width : 1
    }
    const half = GALLERY_GAP / 2
    return [canvasRow(stacks.map((stack, index) => canvasCell('share', 1 / stacks.length,
      stack.items.flatMap((picture, place) => [
        ...(place > 0 ? [canvasSpace(GALLERY_GAP)] : []), canvasPicture(picture, { radius }),
      ]),
      { padding: [0, index === stacks.length - 1 ? 0 : half, 0, index === 0 ? 0 : half] })))]
  }
  const gapShare = GALLERY_GAP / Math.max(at.available, 1)
  const rows = props.layout === 'row' ? [pictures]
    : props.layout === 'feature' ? [pictures.slice(0, 1), pictures.slice(1)]
      : pictures.flatMap((_picture, index) => (index % 2 === 0 ? [pictures.slice(index, index + 2)] : []))
  return rows.filter((items) => items.length > 0).flatMap((items, index) => [
    ...(index > 0 ? [canvasSpace(GALLERY_GAP)] : []),
    canvasRow(items.map((picture) => canvasCell('share', (1 - gapShare * (items.length - 1)) / items.length,
      [canvasPicture(picture, { radius })])), { gapShare }),
  ])
}

const person = ({ props }: Of<'Person'>, at: CanvasAt): EmailCanvasNode[] => {
  const size = E.portrait[props.size ?? 'md']
  const stacked = props.layout === 'stacked'
  const align = stacked ? props.align : 'left'
  const portrait = canvasPortrait(props, props.name, size, align)
  const words = [
    canvasLine(props.name, at, { align, lineHeight: 1.3, weight: 700 }),
    ...written(props.role, 0, (text) => canvasLine(text, at,
      { align, color: canvasQuiet(at), lineHeight: 1.4, size: SMALL })),
    ...written(props.text, 6, (text) => canvasLine(text, at, { align, ...NOTE })),
  ]
  if (stacked) return [...(portrait ? [portrait, canvasSpace(10)] : []), ...words]
  return [canvasRow([
    ...(portrait ? [canvasCell('fixed', size, [portrait], { valign: 'middle' })] : []),
    canvasCell('hug', 0, words, { padding: [0, 0, 0, portrait ? 14 : 0], valign: 'middle' }),
  ], { align: props.align, hug: true })]
}

const quote = ({ props }: Of<'Quote'>, outside: CanvasAt): EmailCanvasNode[] => {
  const at = canvasOn(outside, props.background)
  const { align } = props
  const portrait = canvasPortrait(props, props.name, 48)
  const who = { lineHeight: 1.4, size: 14 }
  const words = [
    ...written(props.name, 0, (text) => canvasLine(text, at, { ...who, weight: 700 })),
    ...written(props.role, 0, (text) => canvasLine(text, at, { ...who, color: canvasQuiet(at) })),
  ]
  const body = [
    canvasLine('“', at, {
      align, color: props.markColor ?? newsletterAccentOn(at.style, at.surface, at.text), face: 'serif', lineHeight: 0.8, size: 44,
    }),
    canvasSpace(6),
    canvasRuns([{ italic: true, text: props.text.trim() }], at, { align, lineHeight: 1.45, size: E.quote[props.size ?? 'md'] }),
    ...(words.length > 0 || portrait ? [canvasSpace(14), canvasRow([
      ...(portrait ? [canvasCell('fixed', 48, [portrait], { valign: 'middle' })] : []),
      canvasCell('hug', 0, words, { padding: [0, 0, 0, portrait ? 12 : 0], valign: 'middle' }),
    ], { align, hug: true })] : []),
  ]
  return props.background
    ? [canvasBox(body, { fill: props.background, padding: all(M.box.paddingX), radius: M.box.radius })] : body
}

const stat = ({ props }: Of<'Stat'>, at: CanvasAt): EmailCanvasNode[] => [
  canvasLine(props.value, at, {
    align: props.align, color: props.color ?? at.text, face: 'heading', lineHeight: 1.1, size: E.stat[props.size ?? 'md'], weight: 700,
  }),
  canvasSpace(4),
  canvasLine(props.label, at, { align: props.align, lineHeight: 1.4, size: SMALL }),
]

const badge = ({ props }: Of<'Badge'>, at: CanvasAt): EmailCanvasNode[] => {
  const outline = props.look === 'outline'
  const colour = mark(props.color, at, outline ? 4.5 : 1.5)
  return [canvasBox(
    [canvasLine(props.text, at, { ...LABEL, color: outline ? colour : newsletterReadableOn(colour), lineHeight: 1.4 })],
    {
      border: outline ? { color: colour, dashed: false, width: 1 } : null, fill: outline ? null : colour,
      padding: edges(E.badge.paddingY, E.badge.paddingX), radius: props.shape === 'square' ? 4 : 999,
    },
    { align: props.align, hug: true },
  )]
}

const NBSP = '\u00a0'
const SEPARATORS = { dot: ` ${NBSP}·${NBSP} `, none: ` ${NBSP}${NBSP}${NBSP} `, pipe: ` ${NBSP}|${NBSP} ` } as const

const menu = ({ props }: Of<'Menu'>, at: CanvasAt): EmailCanvasNode[] => {
  const links = props.links.filter((link) => link.label.trim())
  if (links.length === 0) return []
  // A link's words stay on one line.
  const runs: EmailCanvasRun[] = [{
    text: links.map((link) => link.label.replaceAll(' ', NBSP)).join(SEPARATORS[props.separator ?? 'dot']), weight: 600,
  }]
  return [canvasRuns(runs, at, {
    align: props.align, color: props.color ?? at.text, lineHeight: 1.9,
    size: props.size === 'sm' ? SMALL : props.size === 'lg' ? M.text.sizes.lg : 15,
  })]
}

const steps = ({ props }: Of<'Steps'>, at: CanvasAt): EmailCanvasNode[] => {
  const colour = mark(props.color, at)
  const dot = props.marker === 'dot'
  const size = dot ? 10 : E.marker
  const items = props.items.filter((item) => item.title.trim() || item.text.trim())
  return items.flatMap((item, index) => [
    ...(index > 0 ? [canvasSpace(M.blockGap)] : []),
    canvasRow([
      canvasCell('fixed', size, [dot
        ? canvasBox([], { fill: colour, minHeight: size, radius: size / 2 }, { width: size })
        : tile(props.marker === 'check' ? '✓' : String(index + 1), size, { fill: colour, fontSize: 14, radius: size / 2 }, at)],
      { padding: [dot ? 7 : 0, 0, 0, 0] }),
      canvasCell('fill', 0, [
        ...written(item.title, 0, (text) => canvasLine(text, at, TITLE)),
        ...written(item.text, 2, (text) => canvasLine(text, at, NOTE)),
      ], { padding: [dot ? 0 : 4, 0, 0, 12] }),
    ]),
  ])
}

const table = ({ props }: Of<'Table'>, at: CanvasAt): EmailCanvasNode[] => {
  const rows = props.rows.filter((row) => row.label.trim() || row.value.trim())
  if (rows.length === 0) return []
  const look = props.look ?? 'lines'
  const side = look === 'striped' ? 12 : 0
  const line = (color: string, thickness: number): EmailCanvasNode =>
    ({ align: 'left', color, kind: 'rule', length: null, share: 1, thickness })
  const heading = props.header && (props.header.label.trim() || props.header.value.trim()) ? [canvasRow([
    canvasCell('fill', 0, [canvasLine(props.header.label, at, { ...LABEL, color: canvasQuiet(at) })], { padding: [0, side, 8, side] }),
    canvasCell('hug', 0, [canvasLine(props.header.value, at, { ...LABEL, align: 'right', color: canvasQuiet(at) })],
      { padding: [0, side, 8, 12] }),
  ])] : []
  return [...heading, ...rows.flatMap((row, index) => {
    const total = props.total === true && index === rows.length - 1
    const cell = { lineHeight: 1.4, size: 15 }
    const above = look === 'plain' ? [] : total ? [line(at.text, 2)]
      : look === 'lines' ? [line(newsletterFaintColor(at.text, at.surface), 1)] : []
    const words = canvasRow([
      canvasCell('fill', 0, [
        canvasLine(row.label, at, { ...cell, weight: total ? 700 : 400 }),
        ...written(row.note ?? '', 0, (text) => canvasLine(text, at, { color: canvasQuiet(at), lineHeight: 1.4, size: SMALL })),
      ], { padding: edges(10, side) }),
      canvasCell('hug', 0, [canvasLine(row.value.replaceAll(' ', NBSP), at, { ...cell, align: 'right', weight: total ? 700 : 600 })],
        { padding: [10, side, 10, 12] }),
    ])
    const striped = look === 'striped' && index % 2 === 0 && !total
    return [...above, striped ? canvasBox([words], { fill: newsletterFaintColor(at.text, at.surface, 0.94) }) : words]
  })]
}

const coupon = ({ props }: Of<'Coupon'>, outside: CanvasAt): EmailCanvasNode[] => {
  const at = canvasOn(outside, props.background)
  const { align } = props
  const colour = mark(props.color, at, 3)
  return [canvasBox([
    ...written(props.title, 0, (text) => canvasLine(text, at, { align, lineHeight: 1.4, weight: 700 })),
    canvasSpace(6),
    canvasLine(props.code, at, {
      align, color: colour, face: 'mono', letterSpacing: E.coupon.codeSize * 0.12, lineHeight: 1.3, size: E.coupon.codeSize, weight: 700,
    }),
    canvasSpace(6),
    ...written(props.note, 0, (text) => canvasLine(text, at,
      { align, color: canvasQuiet(at), lineHeight: 1.5, size: SMALL })),
  ], {
    border: { color: colour, dashed: true, width: 2 }, fill: props.background ?? null, padding: all(E.coupon.padding),
    radius: M.box.radius,
  })]
}

const rating = ({ props }: Of<'Rating'>, at: CanvasAt): EmailCanvasNode[] => [
  canvasRuns([
    { color: mark(props.color, at, 3), text: '★'.repeat(props.stars) },
    ...(props.stars < 5 ? [{ color: newsletterFaintColor(at.text, at.surface, 0.7), text: '★'.repeat(5 - props.stars) }] : []),
  ], at, { align: props.align, letterSpacing: 2, lineHeight: 1.2, size: E.rating[props.size ?? 'md'] }),
  ...written(props.text, 4, (text) => canvasLine(text, at, { align: props.align, ...NOTE })),
]

const event = ({ props }: Of<'Event'>, at: CanvasAt): EmailCanvasNode[] => {
  const colour = mark(props.color, at)
  const leaf = canvasBox([
    canvasBox([canvasLine(props.month, at, {
      ...LABEL, align: 'center', color: newsletterReadableOn(colour), lineHeight: 1.5,
    })], { fill: colour, padding: edges(4, 0) }),
    canvasLine(props.day, at, { align: 'center', face: 'heading', lineHeight: 1.6, size: 28, weight: 700 }),
  ], { border: { color: colour, dashed: false, width: 1 }, radius: M.box.radius }, { width: E.event.leaf })
  return [canvasRow([
    canvasCell('fixed', E.event.leaf, [leaf]),
    canvasCell('fill', 0, [
      canvasLine(props.title, at, { face: 'heading', lineHeight: 1.3, size: 18, weight: 700 }),
      ...written(props.details, 4, (text) => canvasLine(text, at, { ...NOTE, color: canvasQuiet(at) })),
    ], { padding: [0, 0, 0, M.blockGap], valign: 'middle' }),
  ])]
}

const feature = ({ props }: Of<'Feature'>, at: CanvasAt): EmailCanvasNode[] => {
  const size = E.feature.tile
  const stacked = props.layout === 'stacked'
  const align = stacked ? props.align : 'left'
  const icon = tile(props.icon, size, {
    fill: props.color ?? newsletterFaintColor(at.style.accentColor, at.surface), fontSize: 22, radius: 10,
  }, at, align)
  const words = [
    canvasLine(props.title, at, { ...TITLE, align }),
    ...written(props.text, 2, (text) => canvasLine(text, at, { align, ...NOTE })),
  ]
  return stacked ? [icon, canvasSpace(10), ...words]
    : [canvasRow([canvasCell('fixed', size, [icon]), canvasCell('fill', 0, words, { padding: [0, 0, 0, 12] })])]
}

const progress = ({ props }: Of<'Progress'>, at: CanvasAt): EmailCanvasNode[] => {
  const bar = (share: number, fill: string) =>
    (share > 0 ? [canvasCell('share', share / 100, [canvasSpace(E.progress)], { fill })] : [])
  return [
    canvasRow([
      canvasCell('fill', 0, [canvasLine(props.label, at, { lineHeight: 1.4, size: 15, weight: 700 })]),
      canvasCell('hug', 0, [canvasLine(props.caption, at, { align: 'right', color: canvasQuiet(at), lineHeight: 1.4, size: SMALL })]),
    ]),
    canvasSpace(6),
    canvasBox([canvasRow([
      ...bar(props.value, mark(props.color, at)), ...bar(100 - props.value, newsletterFaintColor(at.text, at.surface)),
    ])], { radius: E.progress / 2 }),
  ]
}

const faq = ({ props }: Of<'Faq'>, at: CanvasAt): EmailCanvasNode[] => {
  const ruled = props.look !== 'plain'
  return props.items.filter((item) => item.question.trim()).flatMap((item, index): EmailCanvasNode[] => [
    ...(index > 0 ? [canvasSpace(14)] : []),
    ...(ruled && index > 0 ? [{
      align: 'left', color: newsletterFaintColor(at.text, at.surface), kind: 'rule', length: null, share: 1, thickness: 1,
    } as const] : []),
    ...(index > 0 ? [canvasSpace(14)] : []),
    canvasLine(item.question, at, TITLE),
    ...written(item.answer, 4, (text) => canvasLine(text, at, { size: 15 })),
  ])
}

const price = (
  input: { align: EmailCanvasText['align']; amount: string; color?: string | undefined; note: string; size: number; was: string },
  at: CanvasAt,
): EmailCanvasNode[] => [
  canvasRuns([
    { ...(input.color ? { color: input.color } : {}), face: 'heading', text: input.amount, weight: 700 },
    ...(input.was.trim() ? [{ text: ' ' }, {
      color: canvasQuiet(at), size: Math.max(13, Math.round(input.size / 2)), strike: true, text: input.was,
    }] : []),
  ], at, { align: input.align, lineHeight: 1.2, size: input.size }),
  ...written(input.note, 2, (text) => canvasLine(text, at, {
    align: input.align, color: canvasQuiet(at), lineHeight: 1.4, size: SMALL,
  })),
]

const columnShare = (count: number, at: CanvasAt) => {
  const gapShare = M.columnGap / at.available
  return { gapShare, share: (1 - gapShare * (count - 1)) / count }
}

const pricing = ({ props }: Of<'Pricing'>, at: CanvasAt): EmailCanvasNode[] => {
  const plans = props.plans.filter((plan) => plan.name.trim() || plan.price.trim())
  if (plans.length === 0) return []
  const colour = props.color ?? newsletterAccentOn(at.style, at.surface, at.text, 3)
  const { gapShare, share } = columnShare(plans.length, at)
  return [canvasRow(plans.map((plan) => canvasCell('share', share, [
    canvasLine(plan.name, at, { face: 'heading', lineHeight: 1.3, size: 15, weight: 700 }),
    canvasSpace(6),
    ...price({ align: 'left', amount: plan.price, note: plan.period, size: E.price.md, was: '' }, at),
    ...plan.features.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).flatMap((line) => [
      canvasSpace(6),
      canvasRuns([{ color: colour, text: '✓', weight: 700 }, { text: `${NBSP} ${line}` }], at, { lineHeight: 1.45, size: 14 }),
    ]),
    ...written(plan.buttonLabel, 14, (label) =>
      canvasButton({ color: colour, label, look: plan.featured ? 'filled' : 'outline', width: 'full' }, at)),
  ], {
    border: plan.featured ? { color: colour, dashed: false, width: 2 }
      : { color: newsletterFaintColor(at.text, at.surface), dashed: false, width: 1 },
    padding: all(M.cell.padding), radius: M.cell.radius,
  })), { gapShare, phone: 'stack', stackGap: M.blockGap })]
}

type Item = Of<'Products'>['props']['items'][number]
type Sale = { background?: string | undefined; layout: 'side' | 'stacked'; look?: 'filled' | 'outline' | undefined }

const product = (item: Item, sale: Sale, outside: CanvasAt): EmailCanvasNode[] => {
  const at = canvasOn(outside, sale.background)
  const side = sale.layout === 'side'
  const picture = canvasPicture(item)
  const words: EmailCanvasNode[] = [
    canvasLine(item.name, at, { ...TITLE, lineHeight: 1.3 }),
    ...(item.price.trim()
      ? [canvasSpace(4), ...price({ align: 'left', amount: item.price, note: '', size: 18, was: item.was }, at)] : []),
    ...written(item.text, 6, (text) => canvasLine(text, at, NOTE)),
    ...written(item.buttonLabel, 12, (label) =>
      canvasButton({ label, look: sale.look, size: 'sm', width: side ? 'auto' : 'full' }, at)),
  ]
  const body: EmailCanvasNode[] = side ? [canvasRow([
    canvasCell('share', 0.4, [picture], { padding: [0, M.blockGap, 0, 0], phonePadding: [0, 0, M.blockGap, 0] }),
    canvasCell('share', 0.6, words, { valign: 'middle' }),
  ], { phone: 'stack' })] : [picture, canvasSpace(10), ...words]
  return sale.background
    ? [canvasBox(body, { fill: sale.background, padding: all(M.cell.padding), radius: M.cell.radius })] : body
}

/** What a cell two across on a phone keeps round itself: the sent email's `nl-col-pair`. */
export const CANVAS_PAIR_PADDING: EmailCanvasEdges = [0, M.blockGap / 4, M.blockGap, M.blockGap / 4]

const products = ({ props }: Of<'Products'>, at: CanvasAt): EmailCanvasNode[] => {
  const items = props.items.filter((item) => item.name.trim() || item.pictureId || item.stockId)
  const { gapShare, share } = columnShare(props.perRow, at)
  const pair = props.phone === 'pair'
  // Side by side each card is its cell, so every card in a row is as tall as the tallest.
  const onCell = props.background && !pair ? props.background : undefined
  const inside = canvasOn(at, onCell)
  const sale: Sale = { background: onCell ? undefined : props.background, layout: 'stacked', look: props.look }
  const rows: EmailCanvasRow[] = []
  for (let start = 0; start < items.length; start += props.perRow) {
    rows.push(canvasRow(Array.from({ length: props.perRow }, (_unused, index) => {
      const item = items[start + index]
      if (!item) return canvasCell('share', share, [])
      return canvasCell('share', share, product(item, sale, inside), onCell
        ? { fill: onCell, padding: all(M.cell.padding), radius: M.cell.radius }
        : pair ? { phonePadding: CANVAS_PAIR_PADDING } : {})
    }), { gapShare, phone: pair ? 'pair' : 'stack', stackGap: M.blockGap }))
  }
  return rows.flatMap((row, index) => [...(index > 0 ? [canvasSpace(M.blockGap)] : []), row])
}

/** One element's nodes; none when the sent email leaves it out. */
export const canvasElement = (entry: NewsletterElementBlock, at: CanvasAt): EmailCanvasNode[] => {
  switch (entry.type) {
    case 'Hero': return hero(entry, at)
    case 'Quote': return quote(entry, at)
    case 'Person': return person(entry, at)
    case 'Stat': return stat(entry, at)
    case 'Badge': return badge(entry, at)
    case 'Menu': return menu(entry, at)
    case 'Steps': return steps(entry, at)
    case 'Table': return table(entry, at)
    case 'Coupon': return coupon(entry, at)
    case 'Rating': return rating(entry, at)
    case 'Event': return event(entry, at)
    case 'Gallery': return gallery(entry, at)
    case 'Video': return video(entry, at)
    case 'Feature': return feature(entry, at)
    case 'Progress': return progress(entry, at)
    case 'Faq': return faq(entry, at)
    case 'Price': return price({ ...entry.props, size: E.price[entry.props.size ?? 'md'] }, at)
    case 'Pricing': return pricing(entry, at)
    case 'Product': return product(entry.props, entry.props, at)
    case 'Products': return products(entry, at)
  }
}
