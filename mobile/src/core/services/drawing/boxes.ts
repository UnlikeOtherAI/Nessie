import type { DrawnBox, DrawnLayer, DrawnRun } from '@nessie/mobile-ui'
import {
  alignOf, gapsOf, imagesOf, isBackwards, justifyOf, lean, lengthOf, looksOf, measuresOf, placeOf, stoodIn,
} from './box-looks'
import type { Cascade, Style } from './cascade'
import { controlOf, REPLACED } from './controls'
import { columnsOf, standsInGrid } from './grids'
import { HtmlElement, type HtmlNode } from './html'
import { LineMaker, riseOf, standOf } from './lines'
import { markerOf } from './markers'
import { tableOf } from './tables'

/** What an element does and says beyond how it looks. */
export type Meaning = { action?: string; role?: DrawnBox['role']; label?: string; id?: string }

/** A picture the phone reads by this key, or a drawing that is already here. */
export type Picture = { key: string; width?: number; height?: number } | { svg: string }

export type BoxHooks = {
  meaning?: (element: HtmlElement) => Meaning | undefined
  picture?: (address: string) => Picture | null
  /** The box beside which one that is fixed to the window opens. */
  layer?: (element: HtmlElement) => Omit<DrawnLayer, 'box'> | undefined
  /** Boxes fixed to the window lie over the page, or stand at its ends when nothing may cover what is read. */
  fixed: 'over' | 'ends'
}

export type Piece = { style: Style } & ({ text: string } | { element: HtmlElement })

const INLINE = /^inline/
const MEASURES = ['width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight'] as const

const collapsed = (one: number, two: number): number =>
  one >= 0 && two >= 0 ? Math.max(one, two) : one < 0 && two < 0 ? Math.min(one, two) : one + two

/** Turns elements and their styles into boxes that know their measures. */
export class BoxMaker {
  readonly layers: DrawnLayer[] = []
  readonly top: DrawnBox[] = []
  readonly bottom: DrawnBox[] = []
  private readonly styles = new Map<HtmlElement, Style>()

  constructor(readonly cascade: Cascade, readonly hooks: BoxHooks) {}

  styleOf(element: HtmlElement, parent: Style | null): Style {
    const known = this.styles.get(element)
    if (known) return known
    const style = this.cascade.style(element, parent)
    this.styles.set(element, style)
    return style
  }

  /** What stands inside an element, with what the stylesheet adds before and after it. */
  pieces(element: HtmlElement, style: Style): Piece[] {
    const made = (pseudo: string): Piece[] => {
      const own = this.cascade.generated(element, pseudo, style)
      const text = own && contentOf(own.own('content') ?? 'none', element)
      if (!own || text === null || own.word('display') === 'none') return []
      const part = new HtmlElement(`::${pseudo}`, -1)
      part.parent = element
      if (text) part.append({ kind: 'text', text, parent: part })
      this.styles.set(part, own)
      return [{ element: part, style: own }]
    }
    const inside = (node: HtmlNode): Piece[] => {
      if (node.kind === 'text') return [{ text: node.text, style }]
      const own = this.styleOf(node, style)
      const display = own.word('display', 'inline')
      if (display === 'none') return []
      return display === 'contents' ? this.pieces(node, own) : [{ element: node, style: own }]
    }
    if (element.tag.startsWith('::')) return element.children.flatMap(inside)
    return [...made('before'), ...element.children.flatMap(inside), ...made('after')]
  }

  /**
   * The box of one element. `alone` is one whose margins never meet those of what it holds: it stands in a row, a
   * grid or a line.
   */
  box(element: HtmlElement, style: Style, alone: boolean): DrawnBox {
    const display = style.word('display', 'inline')
    const box: DrawnBox = { ...measuresOf(style), ...looksOf(style), ...placeOf(style) }
    // The words of a line have no measures of their own.
    if (display === 'inline') for (const key of MEASURES) delete box[key]
    if (/^inline-/.test(display) || style.word('float', 'none') !== 'none') box.fit = box.width === undefined || undefined
    this.means(box, element)
    const picture = this.backdrop(style)
    const kind = display.replace(/^inline-/, '')
    if (REPLACED.has(element.tag)) Object.assign(box, controlOf(this, element, style, box))
    else if (kind === 'flex') this.flex(box, element, style)
    else if (kind === 'grid') this.grid(box, element, style)
    else if (kind === 'table') tableOf(this, box, element, style)
    else this.flow(box, element, style, alone || kind === 'flow-root')
    if (element.tag === 'button' && (box.height ?? box.minHeight) !== undefined) return lean(stoodIn(box, 'center'))
    if (picture) {
      this.nest(box)
      box.holds = true
      box.children = [picture, ...box.children ?? []]
    }
    return lean(box)
  }

  private means(box: DrawnBox, element: HtmlElement): void {
    const meaning = this.hooks.meaning?.(element)
    if (meaning) Object.assign(box, meaning)
    const level = /^h([1-6])$/.exec(element.tag)?.[1] ?? (element.get('role') === 'heading' ? element.get('aria-level') ?? '2' : undefined)
    if (level) {
      box.level = Number(level) || 2
      if (!box.action) box.role = 'heading'
    }
    const label = element.get('aria-label')?.trim()
    if (label) box.label ??= label
    if (element.get('aria-hidden') === 'true') box.silent = true
  }

  /** A picture behind the box. */
  private backdrop(style: Style): DrawnBox | null {
    const address = imagesOf(style).map(words => /^url\(\s*["']?(.*?)["']?\s*\)$/is.exec(words)?.[1]).find(Boolean)
    const picture = address ? this.hooks.picture?.(address) : null
    if (!picture) return null
    const box: DrawnBox = {
      place: [0, null, null, 0], width: { part: 1 }, height: { part: 1 }, depth: -1, silent: true,
    }
    if ('svg' in picture) return { ...box, drawing: { svg: picture.svg } }
    const fit = style.word('background-size').includes('contain') ? 'contain' as const : 'cover' as const
    return { ...box, picture: { ...picture, fit } }
  }

  /** Makes room for boxes beside words that fill the box themselves. */
  private nest(box: DrawnBox): void {
    if (box.layout && box.layout !== 'line') return
    const { runs, line, words, single, cut, picture, drawing, layout, justify, children } = box
    const inside = lean({ runs, line, words, single, cut, picture, drawing, layout, justify, children })
    for (const key of ['runs', 'line', 'words', 'single', 'cut', 'picture', 'drawing', 'justify'] as const) delete box[key]
    box.layout = 'block'
    box.children = Object.keys(inside).length > 0 ? [inside] : []
  }

  // Blocks

  private flow(box: DrawnBox, element: HtmlElement, style: Style, alone: boolean): void {
    const children: DrawnBox[] = []
    let line: LineMaker | null = null
    let blocks = 0
    const finish = (): void => {
      const lines = line?.finish(style)
      if (lines) children.push(lines)
      line = null
    }
    const marker = style.word('display') === 'list-item' ? markerOf(element, style) : null
    if (marker) {
      box.holds = true
      children.push({ ...marker, place: [box.padding?.[0] ?? 0, { part: 1, plus: 8 }, null, null] })
      blocks += 1
    }
    for (const piece of this.pieces(element, style)) {
      if ('element' in piece && !this.isInline(piece.element, piece.style)) {
        const child = this.placed(piece.element, piece.style, false)
        if (!child) continue
        // What is out of the flow does not end the line it is written in.
        if (!child.place) finish()
        children.push(child)
        blocks += 1
        continue
      }
      line ??= new LineMaker()
      this.inline(line, piece, {})
    }
    finish()
    if (blocks === 0) {
      Object.assign(box, children[0] ?? { layout: 'block' })
      return
    }
    box.layout = 'block'
    box.children = children
    if (!alone && !box.clips && !box.place) this.hoist(box)
  }

  /** Margins of the first and the last box reach out of a box that has nothing of its own in between. */
  private hoist(box: DrawnBox): void {
    const flow = (box.children ?? []).filter(child => !child.place)
    const take = (child: DrawnBox | undefined, side: 0 | 2): void => {
      const own = child?.margin?.[side]
      const around = box.margin?.[side] ?? 0
      if (!child || typeof own !== 'number' || own === 0 || typeof around !== 'number') return
      const margin = [...box.margin ?? [0, 0, 0, 0]]
      margin[side] = collapsed(own, around)
      box.margin = margin
      child.margin = child.margin!.map((item, index) => index === side ? 0 : item)
    }
    if (!box.padding?.[0] && !box.edges?.[0]) take(flow[0], 0)
    if (!box.padding?.[2] && !box.edges?.[2] && box.height === undefined && box.minHeight === undefined) {
      take(flow[flow.length - 1], 2)
    }
  }

  /** The box of an element that is no part of a line, or null when it lies over the page instead. */
  placed(element: HtmlElement, style: Style, alone: boolean): DrawnBox | null {
    const box = this.box(element, style, alone || style.word('position') === 'absolute')
    const float = style.word('float')
    if (float === 'right') box.margin = [box.margin?.[0] ?? 0, box.margin?.[1] ?? 0, box.margin?.[2] ?? 0, null]
    if (style.word('position') !== 'fixed') return box
    if (this.hooks.fixed === 'over') this.layers.push({ box, ...this.hooks.layer?.(element) })
    else {
      const [top, , bottom] = box.place ?? []
      delete box.place
      delete box.shift
      if ((top ?? null) === null && (bottom ?? null) !== null) this.bottom.push(box)
      else this.top.push(box)
    }
    return null
  }

  // Lines

  /** Whether an element is part of a line. One that holds a block is a block itself. */
  isInline(element: HtmlElement, style: Style): boolean {
    if (/^(?:absolute|fixed)$/.test(style.word('position')) || style.word('float', 'none') !== 'none') return false
    const display = style.word('display', 'inline')
    if (display !== 'inline') return INLINE.test(display)
    return element.tag === 'br' || REPLACED.has(element.tag) || element.elements.every(child => {
      const own = this.styleOf(child, style)
      return own.word('display', 'inline') === 'none' || /^(?:absolute|fixed)$/.test(own.word('position'))
        || this.isInline(child, own)
    })
  }

  inline(line: LineMaker, piece: Piece, extra: Partial<DrawnRun>): void {
    if ('text' in piece) return line.words(piece.text, piece.style, extra)
    const { element, style } = piece
    if (element.tag === 'br') return line.end()
    if (element.tag === 'wbr') return
    const whole = style.word('display', 'inline') !== 'inline' || REPLACED.has(element.tag) || this.isBadge(element, style)
    if (whole) {
      const box = this.box(element, style, true)
      if (extra.action && !box.action) Object.assign(box, { action: extra.action, role: 'link' })
      const stand = standOf(style)
      if (box.width === undefined) box.fit = true
      line.box(lean({ ...box, stand }))
      return
    }
    const meaning = this.hooks.meaning?.(element)
    const rise = riseOf(style)
    const next: Partial<DrawnRun> = { ...extra }
    if (meaning?.action) next.action = meaning.action
    if (rise !== undefined) next.rise = (extra.rise ?? 0) + rise
    const { fill } = looksOf(style)
    if (fill) next.fill = fill
    for (const inner of this.pieces(element, style)) this.inline(line, inner, next)
  }

  /** Words with room or edges of their own stand as one box, unless there are so many that they need to wrap. */
  private isBadge(element: HtmlElement, style: Style): boolean {
    const box = { ...measuresOf(style), ...looksOf(style) }
    if (!box.padding && !box.edges && !(box.fill && box.corners)) return false
    return element.text.trim().length <= 48
  }

  // Rows and columns

  /** Every child as a box of its own, words between them too, in the order the page asks for. */
  items(element: HtmlElement, style: Style, look: (box: DrawnBox, style: Style) => void): DrawnBox[] {
    const found: { box: DrawnBox; order: number }[] = []
    let line: LineMaker | null = null
    const finish = (): void => {
      const lines = line?.finish(style)
      if (lines) found.push({ box: lines, order: 0 })
      line = null
    }
    for (const piece of this.pieces(element, style)) {
      if ('text' in piece) {
        line ??= new LineMaker()
        line.words(piece.text, piece.style)
        continue
      }
      finish()
      const box = this.placed(piece.element, piece.style, true)
      if (!box) continue
      if (!box.place) {
        // Its size comes from the row it stands in, not from its own words.
        if (INLINE.test(piece.style.word('display', 'inline')) && !REPLACED.has(piece.element.tag)) delete box.fit
        look(box, piece.style)
      }
      found.push({ box: lean(box), order: Number(piece.style.get('order')) || 0 })
    }
    finish()
    return found.sort((one, two) => one.order - two.order).map(item => item.box)
  }

  private flex(box: DrawnBox, element: HtmlElement, style: Style): void {
    const direction = style.word('flex-direction', 'row')
    const column = direction.startsWith('column')
    box.layout = column ? 'column' : 'row'
    if (direction.endsWith('reverse') !== (!column && isBackwards(style))) box.reversed = true
    if (style.word('flex-wrap', 'nowrap') !== 'nowrap') box.wrap = true
    box.justify = justifyOf(style.word('justify-content'))
    box.align = alignOf(style.word('align-items'))
    box.gaps = gapsOf(style)
    box.children = this.items(element, style, (child, own) => {
      child.grow = Number(own.get('flex-grow')) || undefined
      const shrink = Number(own.get('flex-shrink') ?? 1)
      if (Number.isFinite(shrink) && shrink !== 1) child.shrink = shrink
      child.basis = lengthOf(own, 'flex-basis')
      child.stand = alignOf(own.word('align-self'))
    })
  }

  private grid(box: DrawnBox, element: HtmlElement, style: Style): void {
    box.layout = 'grid'
    box.gaps = gapsOf(style)
    box.align = alignOf(style.word('align-items'))
    const areas = columnsOf(box, style)
    const places = style.word('justify-items')
    box.children = this.items(element, style, (child, own) => standsInGrid(child, own, box, areas, places))
    const flows = style.word('grid-auto-flow').startsWith('column')
    if (flows && !box.tracks && !box.columns) {
      box.layout = 'row'
      const share = style.word('grid-auto-columns').includes('fr')
      if (share) for (const child of box.children) Object.assign(child, { grow: 1, basis: 0 })
    }
  }
}

/** A string, an attribute's words or a quotation mark in `content`. */
const CONTENT =
  /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|attr\(\s*([\w-]+)\s*\)|(open-quote)|(close-quote)/g

/** The words of `content`, or null for none at all. */
const contentOf = (value: string, element: HtmlElement): string | null => {
  if (value === 'none' || value === 'normal') return null
  let words = ''
  for (const match of value.matchAll(CONTENT)) {
    if (match[3]) words += element.get(match[3].toLowerCase()) ?? ''
    else if (match[4] || match[5]) words += match[4] ? '“' : '”'
    else {
      words += (match[1] ?? match[2] ?? '').replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, code: string, letter: string) =>
        code ? String.fromCodePoint(Math.min(parseInt(code, 16) || 0xfffd, 0x10ffff)) : letter)
    }
  }
  return words
}
