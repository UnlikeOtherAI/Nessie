import type { DrawnBox, DrawnEdge, DrawnTrack } from '@nessie/mobile-ui'
import { edgesOf, looksOf, stoodIn } from './box-looks'
import type { BoxMaker } from './boxes'
import type { Style } from './cascade'
import { readFixed, splitWords } from './css-values'
import type { HtmlElement } from './html'

/** A table as a grid whose columns share the room by what stands in them. */

type Cell = { box: DrawnBox; row: number; column: number; rows: number; span: number }
type Row = { element: HtmlElement; styles: Style[]; cells: { element: HtmlElement; style: Style }[] }

const GROUPS = /^table-(?:header-group|row-group|footer-group)$/

type TableParts = { rows: Row[]; captions: [HtmlElement, Style][] }

const rowsOf = (maker: BoxMaker, table: HtmlElement, style: Style): TableParts => {
  const parts: Record<'head' | 'body' | 'foot', Row[]> = { head: [], body: [], foot: [] }
  const captions: [HtmlElement, Style][] = []
  const row = (element: HtmlElement, own: Style, around: Style[], into: Row[]): void => {
    const cells = maker.pieces(element, own).flatMap(piece => 'element' in piece ? [piece] : [])
    into.push({ element, styles: [...around, own], cells })
  }
  for (const piece of maker.pieces(table, style)) {
    if (!('element' in piece)) continue
    const display = piece.style.word('display')
    if (display === 'table-caption') captions.push([piece.element, piece.style])
    else if (GROUPS.test(display)) {
      const into = parts[display.includes('header') ? 'head' : display.includes('footer') ? 'foot' : 'body']
      for (const inner of maker.pieces(piece.element, piece.style)) {
        if ('element' in inner) row(inner.element, inner.style, [piece.style], into)
      }
    } else if (display === 'table-row') row(piece.element, piece.style, [], parts.body)
    else parts.body.push({ element: piece.element, styles: [], cells: [piece] })
  }
  return { rows: [...parts.head, ...parts.body, ...parts.foot], captions }
}

const count = (element: HtmlElement, name: string): number =>
  Math.max(1, Math.min(200, Math.trunc(Number(element.get(name))) || 1))

export const tableOf = (maker: BoxMaker, box: DrawnBox, element: HtmlElement, style: Style): void => {
  const { rows, captions } = rowsOf(maker, element, style)
  const joined = style.word('border-collapse') === 'collapse'
  const cells: Cell[] = []
  const taken = new Set<string>()
  const tracks: DrawnTrack[] = []
  rows.forEach((row, down) => {
    let column = 0
    row.cells.forEach(({ element: cell, style: own }) => {
      while (taken.has(`${down}:${column}`)) column += 1
      const span = count(cell, 'colspan')
      const tall = Math.min(count(cell, 'rowspan'), rows.length - down)
      for (let across = 0; across < span; across += 1) {
        for (let below = 0; below < tall; below += 1) taken.add(`${down + below}:${column + across}`)
        tracks[column + across] ??= { auto: true }
      }
      const made = cellOf(maker, cell, own, row)
      // A width asked for in one cell is that of its column.
      if (made.width !== undefined && span === 1 && 'auto' in tracks[column]!) tracks[column] = { size: made.width }
      delete made.width
      cells.push({ box: made, row: down, column, rows: tall, span })
      column += span
    })
  })
  if (joined) join(cells, box)
  const spacing = splitWords(style.get('border-spacing') ?? '0', ' ').map(word => readFixed(word, style.measure) ?? 0)
  const [across = 0, down = across] = spacing
  const grid: DrawnBox = {
    layout: 'grid', table: true, tracks: tracks.length > 0 ? tracks : [{ auto: true }],
    gaps: joined ? undefined : [down, across],
    children: cells.map(({ box: cell, row, column, rows: tall, span }) =>
      ({ ...cell, row: row + 1, column: column + 1, rows: tall, span })),
  }
  if (!joined && !box.padding && across + down > 0) grid.padding = [down, across, down, across]
  if (box.width === undefined) box.fit = true
  if (captions.length === 0) {
    Object.assign(box, grid)
    return
  }
  box.layout = 'block'
  const named = captions.map(([caption, own]) => ({ below: own.word('caption-side') === 'bottom', box: maker.box(caption, own, true) }))
  box.children = [...named.filter(item => !item.below).map(item => item.box), grid,
    ...named.filter(item => item.below).map(item => item.box)]
}

const cellOf = (maker: BoxMaker, element: HtmlElement, style: Style, row: Row): DrawnBox => {
  const made = maker.box(element, style, true)
  delete made.margin
  delete made.fit
  for (const around of [...row.styles].reverse()) {
    const looks = looksOf(around)
    made.fill ??= looks.fill
    if (!made.blends && looks.blends) made.blends = looks.blends
    const edges = edgesOf(around)
    if (!edges) continue
    // The line of a row runs under every cell of it.
    const own = made.edges ?? [null, null, null, null]
    made.edges = [own[0] ?? edges[0] ?? null, own[1] ?? null, own[2] ?? edges[2] ?? null, own[3] ?? null]
  }
  const meaning = maker.hooks.meaning?.(row.element)
  if (meaning?.action && !made.action) Object.assign(made, meaning)
  const align = style.word('vertical-align', 'middle')
  const justify = align === 'middle' ? 'center' : align === 'bottom' ? 'end' : undefined
  return justify ? stoodIn(made, justify) : made
}

const wider = (one: DrawnEdge | null | undefined, two: DrawnEdge | null | undefined): DrawnEdge | null => {
  if (!one || !two) return one ?? two ?? null
  return two.width > one.width ? two : one
}

/** Where two cells meet they share one line: the upper and the left cell draw it. */
const join = (cells: Cell[], table: DrawnBox): void => {
  const at = new Map<string, Cell>()
  for (const cell of cells) {
    for (let down = 0; down < cell.rows; down += 1) {
      for (let across = 0; across < cell.span; across += 1) at.set(`${cell.row + down}:${cell.column + across}`, cell)
    }
  }
  for (const cell of cells) {
    const edges = cell.box.edges
    if (!edges) continue
    const above = at.get(`${cell.row - 1}:${cell.column}`)
    const before = at.get(`${cell.row}:${cell.column - 1}`)
    const [top, right, bottom, left] = edges
    if (above && top) {
      const [one, two, three, four] = above.box.edges ?? [null, null, null, null]
      above.box.edges = [one ?? null, two ?? null, wider(three, top), four ?? null]
    }
    if (before && left) {
      const [one, two, three, four] = before.box.edges ?? [null, null, null, null]
      before.box.edges = [one ?? null, wider(two, left), three ?? null, four ?? null]
    }
    // The table's own frame stands in for the outer line of a cell.
    cell.box.edges = [above || table.edges?.[0] ? null : top ?? null, right ?? null, bottom ?? null,
      before || table.edges?.[3] ? null : left ?? null]
  }
}
