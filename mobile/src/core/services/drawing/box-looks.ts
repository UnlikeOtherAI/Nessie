import type { DrawnAlign, DrawnBox, DrawnEdge, DrawnJustify, DrawnLength, DrawnRun } from '@nessie/mobile-ui'
import type { Style } from './cascade'
import { isClear, readColor } from './css-colors'
import { SIDES } from './css-shorthand'
import { readAngle, readFixed, readLength, splitWords } from './css-values'

/** Reads the looks and measures of one box out of its style. */

export const colorOf = (style: Style): string => {
  const own = style.own('color')
  const around = style.parent ? colorOf(style.parent) : '#000000'
  return own === undefined ? around : readColor(own, around) ?? around
}

export const lengthOf = (style: Style, name: string): DrawnLength | undefined => {
  const value = style.get(name)
  return value === undefined ? undefined : readLength(value, style.measure)
}

const fixedOf = (style: Style, name: string): number | undefined => readFixed(style.get(name), style.measure)

const LINE_WIDTHS: Record<string, number> = { thin: 1, medium: 3, thick: 5 }

const edgeOf = (style: Style, name: string): DrawnEdge | null => {
  const kind = style.word(`${name}-style`, 'none')
  if (kind === 'none' || kind === 'hidden') return null
  const words = style.word(`${name}-width`, 'medium')
  const width = LINE_WIDTHS[words] ?? readFixed(words, style.measure) ?? 0
  if (width <= 0) return null
  const color = readColor(style.get(`${name}-color`) ?? 'currentcolor', colorOf(style)) ?? '#000000'
  return { width, color, ...(kind === 'dashed' || kind === 'dotted' ? { dashed: true } : {}) }
}

export const edgesOf = (style: Style): (DrawnEdge | null)[] | undefined => {
  const edges = SIDES.map(side => edgeOf(style, `border-${side}`))
  return edges.some(Boolean) ? edges : undefined
}

export const paddingOf = (style: Style): DrawnLength[] | undefined => {
  const sides = SIDES.map(side => lengthOf(style, `padding-${side}`) ?? 0)
  return sides.some(side => side !== 0) ? sides : undefined
}

const marginOf = (style: Style): (DrawnLength | null)[] | undefined => {
  const sides = SIDES.map((side, index) => {
    if (style.word(`margin-${side}`) === 'auto') return index % 2 === 0 ? 0 : null
    return lengthOf(style, `margin-${side}`) ?? 0
  })
  return sides.some(side => side !== 0) ? sides : undefined
}

/** Leaves out what says nothing, so that a page stays small on its way to the phone. */
export const lean = (box: DrawnBox): DrawnBox => {
  for (const key of Object.keys(box) as (keyof DrawnBox)[]) if (box[key] === undefined) delete box[key]
  return box
}

const HUGS = /^(?:-webkit-|-moz-)?(?:fit|max|min)-content$/

const scrolls = (value: string): boolean => value === 'auto' || value === 'scroll'

/** How much room the box asks for. */
export const measuresOf = (style: Style): DrawnBox => {
  const padding = paddingOf(style)
  const edges = edgesOf(style)
  const width = lengthOf(style, 'width')
  const box: DrawnBox = {
    padding, edges, margin: marginOf(style), width, height: lengthOf(style, 'height'),
    minWidth: lengthOf(style, 'min-width'), minHeight: lengthOf(style, 'min-height'),
    maxWidth: lengthOf(style, 'max-width'), maxHeight: lengthOf(style, 'max-height'),
  }
  if (HUGS.test(style.word('width'))) box.fit = true
  const ratio = splitWords(style.word('aspect-ratio').replace(/\//g, ' / ').replace('auto', ''), '/').map(Number)
  if (ratio.length > 0 && ratio[0]! > 0) box.ratio = ratio[0]! / (ratio[1] || 1)
  // Nothing scrolls inside a drawn page: a box that would is as tall as what it holds.
  if (scrolls(style.word('overflow-y'))) {
    box.maxHeight = undefined
    if (typeof box.height === 'number') {
      box.minHeight ??= box.height
      box.height = undefined
    }
  }
  const measured = [box.width, box.height, box.minWidth, box.minHeight, box.maxWidth, box.maxHeight,
    lengthOf(style, 'flex-basis')]
  if (style.word('box-sizing') !== 'border-box' && (padding || edges) && measured.some(item => item !== undefined)) {
    box.inner = true
  }
  return box
}

type Blend = NonNullable<DrawnBox['blends']>[number]

const SIDE_ANGLES: Record<string, number> = { top: 0, right: 90, bottom: 180, left: 270 }

const angleOf = (words: string): number | undefined => {
  if (!words.startsWith('to ')) return readAngle(words)
  const sides = words.slice(3).trim().split(/\s+/)
  if (sides.length < 2) return SIDE_ANGLES[sides[0]!]
  const right = sides.includes('right')
  return sides.includes('top') ? (right ? 45 : 315) : right ? 135 : 225
}

/** A gradient that runs straight. The others stand in with their colours from top to bottom. */
const blendOf = (words: string, style: Style): Blend | undefined => {
  const match = /^(?:-webkit-)?(linear|radial|conic)-gradient\((.*)\)$/is.exec(words.trim())
  if (!match) return undefined
  const parts = splitWords(match[2]!, ',')
  const angle = match[1]!.toLowerCase() === 'linear' ? angleOf(parts[0]?.toLowerCase() ?? '') : undefined
  const current = colorOf(style)
  const stops: { color: string; offset: number | undefined }[] = []
  for (const part of parts) {
    const pieces = splitWords(part, ' ')
    const color = pieces.map(piece => readColor(piece, current)).find(Boolean)
    if (!color) continue
    const places = pieces.map(piece => readLength(piece, style.measure))
      .filter((place): place is { part: number } => typeof place === 'object' && 'part' in place)
    if (places.length === 0) stops.push({ color, offset: undefined })
    else places.forEach(place => stops.push({ color, offset: Math.max(0, Math.min(1, place.part)) }))
  }
  if (stops.length < 2) return undefined
  stops[0]!.offset ??= 0
  stops[stops.length - 1]!.offset ??= 1
  // Stops without a place share out the way between those that have one.
  stops.forEach((stop, index) => {
    if (stop.offset !== undefined) return
    const next = stops.findIndex((item, place) => place > index && item.offset !== undefined)
    const before = stops[index - 1]!.offset!
    stop.offset = before + (stops[next]!.offset! - before) / (next - index + 1)
  })
  let least = 0
  const placed = stops.map(stop => {
    least = Math.max(least, stop.offset!)
    return { color: stop.color, offset: least }
  })
  return { angle: angle ?? 180, stops: placed }
}

export const imagesOf = (style: Style): string[] => {
  const value = style.get('background-image')
  return value === undefined || value === 'none' ? [] : splitWords(value, ',')
}

const paintsWords = (style: Style): boolean => style.word('background-clip') === 'text'

/** The colour of words, which may be the first of a gradient that shows only through them. */
export const inkOf = (style: Style): string => {
  const fill = style.get('text-fill-color')
  const color = (fill && readColor(fill, colorOf(style))) || colorOf(style)
  if (!isClear(color)) return color
  for (let above: Style | null = style; above; above = above.parent) {
    if (!paintsWords(above)) continue
    const from = above
    const blend = imagesOf(from).map(words => blendOf(words, from)).find(Boolean)
    if (blend) return blend.stops[0]!.color
  }
  return color
}

const shadowsOf = (style: Style): DrawnBox['shadows'] => {
  const value = style.word('box-shadow', 'none')
  if (value === 'none') return undefined
  const shadows = splitWords(value, ',').flatMap(words => {
    const pieces = splitWords(words, ' ')
    if (pieces.includes('inset')) return []
    const lengths = pieces.map(piece => readFixed(piece, style.measure)).filter(item => item !== undefined)
    if (lengths.length < 2) return []
    const color = pieces.map(piece => readColor(piece, colorOf(style))).find(Boolean) ?? colorOf(style)
    const [x, y, blur = 0, spread = 0] = lengths
    return isClear(color) ? [] : [{ x: x!, y: y!, blur, spread, color }]
  })
  return shadows.length > 0 ? shadows : undefined
}

/** A shadow that only draws a line around the inside of the box. Other inner shadows are left out. */
const ringOf = (style: Style): DrawnBox['outline'] => {
  for (const words of splitWords(style.get('box-shadow') ?? '', ',')) {
    const pieces = splitWords(words, ' ')
    if (!pieces.includes('inset')) continue
    const lengths = pieces.map(piece => readFixed(piece, style.measure)).filter(item => item !== undefined)
    const [x, y, blur = 0, spread = 0] = lengths
    if (x !== 0 || y !== 0 || blur !== 0 || spread <= 0) continue
    const color = pieces.map(piece => readColor(piece, colorOf(style))).find(Boolean) ?? colorOf(style)
    if (!isClear(color)) return { width: spread, color, offset: -spread }
  }
  return undefined
}

const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left']

/** Colours, corners, shadows and how much of what is under the box shows. */
export const looksOf = (style: Style): DrawnBox => {
  const corners = CORNERS.map(corner => lengthOf(style, `border-${corner}-radius`) ?? 0)
  const fill = readColor(style.get('background-color') ?? 'transparent', colorOf(style))
  const blends = paintsWords(style) ? []
    : imagesOf(style).map(words => blendOf(words, style)).filter(item => item !== undefined)
  const outline = edgeOf(style, 'outline')
  const opacity = Number(style.get('opacity')?.replace(/^([\d.]+)%$/, (_, part: string) => String(Number(part) / 100)) ?? 1)
  const clips = [style.word('overflow-x'), style.word('overflow-y')].some(item => item === 'hidden' || item === 'clip')
  const hidden = style.word('visibility') === 'hidden'
  return {
    corners: corners.some(corner => corner !== 0) ? corners : undefined,
    fill: isClear(fill) || paintsWords(style) ? undefined : fill, blends: blends.length > 0 ? blends : undefined,
    shadows: shadowsOf(style), clips: clips || undefined,
    outline: outline ? { ...outline, offset: fixedOf(style, 'outline-offset') ?? 0 } : ringOf(style),
    opacity: hidden ? 0 : Number.isFinite(opacity) && opacity < 1 ? Math.max(0, opacity) : undefined,
    silent: hidden || undefined,
  }
}

const plus = (one: DrawnLength, two: DrawnLength): DrawnLength => {
  if (one === 0) return two
  if (two === 0 || typeof two !== 'number') return one
  if (typeof one === 'number') return one + two
  return 'part' in one ? { part: one.part, plus: (one.plus ?? 0) + two } : one
}

/** Where the box stands when it does not simply follow the one before it. */
export const placeOf = (style: Style): DrawnBox => {
  const position = style.word('position', 'static')
  const box: DrawnBox = {}
  const depth = Number(style.get('z-index'))
  if (Number.isFinite(depth) && depth !== 0) box.depth = Math.max(-1e6, Math.min(1e6, Math.trunc(depth)))
  let across: DrawnLength = 0
  let down: DrawnLength = 0
  if (position !== 'static') box.holds = true
  if (position === 'absolute' || position === 'fixed') box.place = SIDES.map(side => lengthOf(style, side) ?? null)
  if (position === 'relative') {
    const [top, right, bottom, left] = SIDES.map(side => lengthOf(style, side))
    across = typeof left === 'number' ? left : typeof right === 'number' ? -right : 0
    down = typeof top === 'number' ? top : typeof bottom === 'number' ? -bottom : 0
  }
  const moved = style.word('translate', 'none')
  const moves = moved === 'none' ? [] : [`translate(${moved.split(/\s+/).join(',')})`]
  for (const part of [...splitWords(style.word('transform'), ' '), ...moves]) {
    const match = /^(translate[xy]?|translate3d|rotatez?)\((.*)\)$/.exec(part)
    if (!match) continue
    box.holds = true
    const values = splitWords(match[2]!, ',')
    if (match[1]!.startsWith('rotate')) {
      box.turn = readAngle(values[0] ?? '') || undefined
      continue
    }
    const lengths = values.map(value => readLength(value, style.measure) ?? 0)
    if (match[1] !== 'translatey') across = plus(lengths[0] ?? 0, across)
    if (match[1] !== 'translatex') down = plus(lengths[match[1] === 'translatey' ? 0 : 1] ?? 0, down)
  }
  if (across !== 0 || down !== 0) box.shift = [across, down]
  return lean(box)
}

const JUSTIFY: Record<string, DrawnJustify> = {
  center: 'center', end: 'end', 'flex-end': 'end', right: 'end', 'space-between': 'between', 'space-around': 'around',
  'space-evenly': 'evenly',
}

export const justifyOf = (value: string): DrawnJustify | undefined => JUSTIFY[value.replace(/^(?:un)?safe /, '')]

const ALIGN: Record<string, DrawnAlign> = {
  center: 'center', end: 'end', 'flex-end': 'end', 'self-end': 'end', start: 'start', 'flex-start': 'start',
  'self-start': 'start', stretch: 'stretch', baseline: 'baseline', 'first baseline': 'baseline',
}

export const alignOf = (value: string): DrawnAlign | undefined => ALIGN[value.replace(/^(?:un)?safe /, '')]

export const gapsOf = (style: Style): number[] | undefined => {
  const gaps = [fixedOf(style, 'row-gap') ?? 0, fixedOf(style, 'column-gap') ?? 0]
  return gaps.some(gap => gap > 0) ? gaps : undefined
}

export const isBackwards = (style: Style): boolean => style.word('direction') === 'rtl'

/** Which side the words of a box stand at. */
export const wordsOf = (style: Style): DrawnBox['words'] => {
  const align = style.word('text-align', 'start')
  if (align === 'center' || align === '-webkit-center') return 'center'
  if (align === 'end') return 'end'
  if (align === 'right') return isBackwards(style) ? undefined : 'end'
  return align === 'left' && isBackwards(style) ? 'end' : undefined
}

/** The height of one line of words. */
export const lineOf = (style: Style): number => {
  const value = style.word('line-height', 'normal')
  if (value === 'normal') return style.font * 1.2
  if (/^[\d.]+$/.test(value)) return style.font * Number(value)
  if (value.endsWith('%')) return style.font * parseFloat(value) / 100
  const { scale, font, ...page } = style.measure
  const plain = readFixed(value, { ...page, root: 16, scale: 1, font: font / scale })
  return plain === undefined ? style.font * 1.2 : plain * scale
}

const MONO = /mono|menlo|consolas|courier|fira code|source code|sf mono/i
const SERIF = /(?:^|[^-])\bserif|georgia|times|garamond|palatino|merriweather|playfair|lora|baskerville|cambria/i

const familyOf = (style: Style): DrawnRun['family'] => {
  const first = splitWords(style.get('font-family') ?? '', ',').filter(word => !/^(?:inherit|system-ui)$/.test(word))
  const names = first.join(',')
  if (MONO.test(names)) return 'mono'
  return /sans-serif/i.test(names) ? undefined : SERIF.test(names) ? 'serif' : undefined
}

const weightOf = (style: Style): number => {
  const words = style.word('font-weight', '400')
  if (words === 'bold') return 700
  if (words === 'bolder') return 700
  if (words === 'lighter') return 300
  return words === 'normal' ? 400 : Number(words) || 400
}

/** Everything about words but the words. */
export const runOf = (style: Style): Omit<DrawnRun, 'text'> => {
  const lines = style.word('text-decoration-line')
  const spacing = readFixed(style.get('letter-spacing'), style.measure)
  const weight = weightOf(style)
  const family = familyOf(style)
  return {
    size: style.font, color: inkOf(style), ...(weight === 400 ? {} : { weight }), ...(family ? { family } : {}),
    ...(/^(?:italic|oblique)/.test(style.word('font-style')) ? { italic: true } : {}),
    ...(lines.includes('underline') ? { underline: true } : {}), ...(lines.includes('line-through') ? { strike: true } : {}),
    ...(spacing ? { spacing } : {}),
  }
}

/** Puts what a box holds into the middle (or at the end) of its height, once that is more than it needs. */
export const stoodIn = (box: DrawnBox, justify: 'center' | 'end'): DrawnBox => {
  if (box.layout === 'row' || box.layout === 'grid') return box
  if (box.layout === 'column') return { ...box, justify: box.justify ?? justify }
  const { runs, line, words, single, cut, layout, justify: inner, children, ...outside } = box
  return {
    ...outside, layout: 'column', justify,
    children: [lean({ layout, runs, line, words, single, cut, justify: inner, children })],
  }
}
