import type { SpreadsheetLayout, SpreadsheetSelection } from '@nessie/schemas'

/** As in the phone apps, one cell means all used rows and columns. The first row is the header. */
export const firstFilterRange = (
  selection: SpreadsheetSelection, extent: SpreadsheetLayout['extent'],
): SpreadsheetSelection | null => {
  const { rows, columns } = extent
  const single = selection.r0 === selection.r1 && selection.c0 === selection.c1
  const range = single ? { r0: 1, c0: 1, r1: rows, c1: columns } : {
    ...selection, r1: Math.min(selection.r1, rows), c1: Math.min(selection.c1, columns),
  }
  return range.r1 > range.r0 && range.c1 >= range.c0 ? range : null
}
