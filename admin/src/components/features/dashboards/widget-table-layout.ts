/**
 * How a table widget's columns share its card.
 *
 * The table fits its card: a short column — an identifier, a number, a date, a
 * chip — keeps the width its content needs, and prose columns share what is
 * left and truncate, so a long message never pushes the last column out of
 * sight. A table of short columns only shares the card in proportion. Narrower
 * than its floor the table scrolls sideways instead of crushing every column.
 *
 * Widths are estimated from the text rather than measured from the DOM, so the
 * layout is decided in the same render that draws it and is a pure function of
 * the data.
 */

import type { TableColumnDisplay } from '@nessie/schemas'

/** A cell pads 8px each side. */
const CELL_PADDING = 16
/** At most this wide, a column is short content and keeps its full width. */
const SHORT_COLUMN_WIDTH = 190
/** The narrowest a prose column is squeezed before the table scrolls sideways. */
const MIN_PROSE_WIDTH = 150
/** Room for a bar cell's track, a chip's own padding, and the expand control over the last heading. */
const BAR_ROOM = 72
const CHIP_ROOM = 18
const EXPAND_ROOM = 28

/**
 * How wide a string draws in the embedded table's 12px text, near enough to
 * give a column its room: capitals and digits are wide, punctuation is narrow.
 * An estimate that runs a little long costs a few pixels of air; one that runs
 * short would truncate an identifier.
 */
const textWidth = (text: string): number => {
  let width = 0
  for (const glyph of text) {
    width += /[A-Z]/.test(glyph) ? 8.4 : /[0-9]/.test(glyph) ? 7 : /[\s.,:;'|!·-]/.test(glyph) ? 4 : 6.4
  }
  return width
}

export type TableColumnContent = {
  display?: TableColumnDisplay
  label: string
  /** The column's formatted cells, as they will be drawn. */
  texts: string[]
}

export type TableColumnLayout = {
  /** A CSS width per column; `undefined` is a prose column taking what is left. */
  widths: (string | undefined)[]
  /** The table's minimum width in pixels, below which it scrolls. */
  floor: number
}

export const tableColumnLayout = (columns: TableColumnContent[]): TableColumnLayout => {
  const natural = columns.map((column, position) =>
    Math.ceil(column.texts.reduce((widest, text) => Math.max(widest, textWidth(text)), textWidth(column.label)))
      + CELL_PADDING
      + (column.display === 'bar' ? BAR_ROOM : column.display === 'badge' ? CHIP_ROOM : 0)
      + (position === columns.length - 1 ? EXPAND_ROOM : 0))
  const prose = natural.map((width) => width > SHORT_COLUMN_WIDTH)
  const total = natural.reduce((sum, width) => sum + width, 0)

  return {
    widths: natural.map((width, position) => {
      if (!prose.includes(true)) return `${((width / total) * 100).toFixed(2)}%`
      return prose[position] ? undefined : `${width}px`
    }),
    floor: natural.reduce((sum, width, position) => sum + (prose[position] ? MIN_PROSE_WIDTH : width), 0),
  }
}
