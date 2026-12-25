import type { DrawnBox } from '@nessie/mobile-ui'
import { gapsOf, lengthOf } from './box-looks'
import type { Style } from './cascade'
import { lengthAt } from './css-values'
import { columnsOf, standsInGrid } from './grids'
import type { HtmlElement } from './html'

/** What a grid of this width gives one of its children. */
const cellOf = (element: HtmlElement, style: Style, grid: Style, whole: number): number => {
  const box: DrawnBox = {}
  const areas = columnsOf(box, grid)
  const beside = element.parent?.elements ?? [element]
  const gap = gapsOf(grid)?.[1] ?? 0
  const even = (count: number): number => (whole - gap * (count - 1)) / Math.max(1, count)
  if (box.columns) {
    const least = Math.max(1, lengthAt(box.columns.least, whole) ?? whole)
    const fits = Math.max(1, Math.floor((whole + gap) / (least + gap)))
    return even(box.columns.keep ? fits : Math.min(fits, beside.length))
  }
  const { tracks } = box
  if (!tracks) return grid.word('grid-auto-flow').startsWith('column') ? even(beside.length) : whole
  const stands: DrawnBox = {}
  standsInGrid(stands, style, box, areas, '')
  const sizes = tracks.map(track => 'size' in track ? lengthAt(track.size, whole) ?? 0 : 0)
  const free = Math.max(0, whole - gap * (tracks.length - 1) - sizes.reduce((sum, size) => sum + size, 0))
  const parts = tracks.map(track => 'share' in track ? track.share : 0)
  // Columns that go by what they hold share the room where no other does.
  const shares = parts.some(Boolean) ? parts : tracks.map(track => 'auto' in track ? 1 : 0)
  const all = shares.reduce<number>((sum, share) => sum + share, 0) || 1
  const first = stands.column === undefined ? beside.indexOf(element) % tracks.length : stands.column - 1
  const span = Math.min(stands.span ?? 1, tracks.length - first)
  let width = gap * (span - 1)
  for (let at = first; at < first + span; at += 1) width += sizes[at]! + free * shares[at]! / all
  return width
}

/**
 * About how wide a box is inside. The phone lays the page out later, but the size of the words in a container goes by
 * its width, so it is reckoned from the boxes around it.
 */
export const roomOf = (element: HtmlElement, style: Style, window: number): number => {
  const { parent } = style
  const around = parent && element.parent ? roomOf(element.parent, parent, window) : window
  const whole = parent?.word('display').endsWith('grid') ? cellOf(element, style, parent, around) : around
  const side = (name: string): number => lengthAt(lengthOf(style, name), whole) ?? 0
  const padding = side('padding-left') + side('padding-right')
  const asked = lengthAt(lengthOf(style, 'width'), whole)
  const own = asked ?? whole - side('margin-left') - side('margin-right')
  const most = lengthAt(lengthOf(style, 'max-width'), whole)
  const outer = most === undefined ? own : Math.min(own, most)
  const inner = asked !== undefined && style.word('box-sizing') !== 'border-box' ? outer : outer - padding
  return Math.max(0, inner)
}
